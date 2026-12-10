package api

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"

	"within/server/internal/hub"
)

type wsIn struct {
	T string          `json:"t"`
	D json.RawMessage `json:"d"`
}

// ws upgrades to a WebSocket. Auth is the same Bearer header as REST (never a URL parameter, which would be logged).
func (s *Server) ws(w http.ResponseWriter, r *http.Request) {
	ctx, err := s.authenticate(r)
	if err != nil {
		http.Error(w, "unauthorized", 401)
		return
	}
	if ctx.Value(keyScope) != "full" || ctx.Value(keyPending) == true {
		http.Error(w, "forbidden", 403) // a Siri token or an account pending deletion gets no live feed
		return
	}
	uid := ctx.Value(keyUser).(uuid.UUID)
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(64 << 10)

	cctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sid := ctx.Value(keySession).(uuid.UUID)
	c := hub.NewClient(uid, sid, cancel)
	connID := uuid.NewString()
	first := s.Hub.Add(c)
	s.connAlive(uid, connID, false)
	mWSConns.Inc()
	if first {
		s.presence(cctx, uid, true)
	}
	defer func() {
		mWSConns.Dec()
		s.connGone(uid, connID)
		if s.Hub.Remove(c) {
			s.presence(context.Background(), uid, false)
		}
	}()

	go func() { // writer: frames + keepalive pings
		t := time.NewTicker(25 * time.Second)
		defer t.Stop()
		defer cancel()
		for {
			select {
			case b := <-c.Send:
				wctx, wc := context.WithTimeout(cctx, 10*time.Second)
				err := conn.Write(wctx, websocket.MessageText, b)
				wc()
				if err != nil {
					return
				}
			case <-t.C:
				// A socket must not outlive its session: another server may have revoked it, or the account was locked.
				if !s.sessionIsFull(cctx, sid) {
					return
				}
				s.connAlive(uid, connID, c.IsForeground())
				pctx, pc := context.WithTimeout(cctx, 10*time.Second)
				err := conn.Ping(pctx)
				pc()
				if err != nil {
					return
				}
			case <-cctx.Done():
				return
			}
		}
	}()

	typingAt := map[uuid.UUID]time.Time{}
	for {
		_, data, err := conn.Read(cctx)
		if err != nil {
			return
		}
		var in wsIn
		if json.Unmarshal(data, &in) != nil {
			s.wsErr(uid, "bad_json", "")
			continue
		}
		s.wsHandle(cctx, c, uid, connID, in, typingAt)
	}
}

func (s *Server) wsErr(uid uuid.UUID, code, ref string) {
	b, _ := json.Marshal(frame{T: "error", D: map[string]string{"code": code, "ref": ref}})
	s.Hub.Send(uid, b)
}

func (s *Server) wsHandle(ctx context.Context, c *hub.Client, uid uuid.UUID, connID string, in wsIn, typingAt map[uuid.UUID]time.Time) {
	switch in.T {
	case "ping":
		b, _ := json.Marshal(frame{T: "pong"})
		s.Hub.Send(uid, b)
	case "fg":
		var on bool
		if json.Unmarshal(in.D, &on) == nil {
			c.SetForeground(on)
			s.connAlive(uid, connID, on)
		}
	case "loc":
		var d struct {
			Points []pointDTO `json:"points"`
		}
		if json.Unmarshal(in.D, &d) != nil {
			s.wsErr(uid, "bad_payload", in.T)
			return
		}
		if !s.allow("loc:"+uid.String(), 240, time.Minute) {
			s.wsErr(uid, "rate_limited", in.T)
			return
		}
		if _, err := s.ingest(ctx, uid, d.Points); err != nil {
			s.wsErr(uid, errCode(err), in.T)
		}
	case "msg":
		var d messageIn
		if json.Unmarshal(in.D, &d) != nil {
			s.wsErr(uid, "bad_payload", in.T)
			return
		}
		if !s.allow("msg:"+uid.String(), 120, time.Minute) {
			s.wsErr(uid, "rate_limited", in.T)
			return
		}
		m, err := s.sendMessage(ctx, uid, d)
		if err != nil {
			s.wsErr(uid, errCode(err), in.T)
			return
		}
		b, _ := json.Marshal(frame{T: "ack", D: map[string]any{"client_id": d.ClientID, "id": m.ID, "created_at": m.CreatedAt}})
		s.Hub.Send(uid, b)
	case "delivered":
		var d struct {
			RoomID    uuid.UUID `json:"room_id"`
			MessageID int64     `json:"message_id"`
		}
		if json.Unmarshal(in.D, &d) != nil {
			return
		}
		if err := s.markDelivered(ctx, uid, d.RoomID, d.MessageID); err != nil {
			s.wsErr(uid, errCode(err), in.T)
		}
	case "typing", "recording":
		var d struct {
			RoomID uuid.UUID `json:"room_id"`
		}
		if json.Unmarshal(in.D, &d) != nil {
			return
		}
		if time.Since(typingAt[d.RoomID]) < 2*time.Second {
			return
		}
		typingAt[d.RoomID] = time.Now()
		if ok, _ := s.isRoomMember(ctx, d.RoomID, uid); !ok {
			return
		}
		members, _ := s.roomMembers(ctx, d.RoomID)
		var others []uuid.UUID
		for _, m := range members {
			if m != uid {
				others = append(others, m)
			}
		}
		s.deliver(s.permitted(ctx, uid, in.T, others), &frame{T: in.T, U: &uid, D: map[string]any{"room_id": d.RoomID}}, nil, false)
	default:
		s.wsErr(uid, "unknown_type", in.T)
	}
}

func errCode(err error) string {
	if he, ok := err.(*httpErr); ok {
		return he.msg
	}
	slog.Error("ws handler", "err", err)
	return "internal"
}

func (s *Server) presence(ctx context.Context, uid uuid.UUID, online bool) {
	mates, err := s.sharingMates(ctx, uid)
	if err != nil {
		return
	}
	s.deliver(s.permitted(ctx, uid, "online", mates), &frame{T: "presence", U: &uid, D: map[string]any{"online": online, "at": time.Now().UTC()}}, nil, false)
}

// sessionIsFull re-checks that a session is still alive, full-scope and belongs to an account in good standing.
func (s *Server) sessionIsFull(ctx context.Context, sid uuid.UUID) bool {
	var ok bool
	err := s.DB.QueryRow(ctx, `SELECT NOT s.revoked AND s.expires_at > now() AND s.scope='full' AND u.deletion_due_at IS NULL AND u.suspended_at IS NULL
		FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=$1`, sid).Scan(&ok)
	return err == nil && ok
}
