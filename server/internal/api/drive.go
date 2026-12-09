package api

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"

	"within/server/internal/geo"
	"within/server/internal/push"
)

const (
	driveSpeed      = 6.0             // m/s (22 km/h): faster counts as driving
	driveStopAfter  = 4 * time.Minute // standing still this long ends a drive
	driveStaleAfter = 6 * time.Minute // no fixes for this long ends it too (phone off, tunnel, app killed)
	driveMinDist    = 800.0           // shorter hops are not announced
	driveMinTime    = 2 * time.Minute
	speedPushEvery  = 15 * time.Minute // a fast driver is reported at most this often
)

// driveState lives in Redis while someone is driving, so any server instance can continue it.
type driveState struct {
	Active    bool      `json:"a"`
	Cand      int       `json:"c"` // consecutive fast fixes before it counts as a drive
	Start     time.Time `json:"s"`
	LastMove  time.Time `json:"m"`
	LastTS    time.Time `json:"t"`
	LastLat   float64   `json:"la"`
	LastLng   float64   `json:"lo"`
	LastSpeed float64   `json:"v"`
	DistM     float64   `json:"d"`
	MaxSpeed  float64   `json:"x"`
	Risky     int       `json:"r"`
	SpeedPush time.Time `json:"p"`
}

const driveZSet = "drv:active"

func (s *Server) loadDrive(uid uuid.UUID) (st driveState) {
	s.cacheGet("drv:"+uid.String(), &st)
	return
}

func (s *Server) saveDrive(uid uuid.UUID, st driveState) {
	s.cacheSet("drv:"+uid.String(), st, 2*time.Hour)
	rc, cancel := rctx()
	defer cancel()
	s.Redis.ZAdd(rc, driveZSet, redisZ(float64(st.LastTS.Unix()), uid.String()))
}

func (s *Server) clearDrive(uid uuid.UUID) {
	s.cacheDel("drv:" + uid.String())
	rc, cancel := rctx()
	defer cancel()
	s.Redis.ZRem(rc, driveZSet, uid.String())
}

// trackDrive follows one fresh fix: announces when a drive starts and ends, counts risky moments, and reports fast
// driving to circles whose admins set a speed alert.
func (s *Server) trackDrive(ctx context.Context, uid uuid.UUID, p pointDTO) {
	st := s.loadDrive(uid)
	speed := float64(p.Speed)
	if !st.LastTS.IsZero() && p.TS.Before(st.LastTS) {
		return // an old point arriving late
	}
	dt := p.TS.Sub(st.LastTS).Seconds()

	if st.Active && !st.LastTS.IsZero() && p.TS.Sub(st.LastTS) > driveStaleAfter {
		s.finishDrive(ctx, uid, st)
		st = driveState{}
		dt = 0
	}
	if !st.Active {
		if speed < driveSpeed {
			if st.Cand != 0 {
				st.Cand = 0
				s.saveDrive(uid, st)
			}
			if st.LastTS.IsZero() {
				return
			}
			st.LastLat, st.LastLng, st.LastTS, st.LastSpeed = p.Lat, p.Lng, p.TS, speed
			s.saveDrive(uid, st)
			return
		}
		st.Cand++
		if st.Cand == 1 {
			st.Start = p.TS
		}
		if !st.LastTS.IsZero() && dt > 0 && dt <= 60 {
			st.DistM += geo.Haversine(st.LastLat, st.LastLng, p.Lat, p.Lng)
		}
		st.MaxSpeed = max(st.MaxSpeed, speed)
		st.LastLat, st.LastLng, st.LastTS, st.LastSpeed, st.LastMove = p.Lat, p.Lng, p.TS, speed, p.TS
		if st.Cand >= 3 {
			st.Active = true
			s.announceDrive(ctx, uid, "drive_start", nil, func(name string, circle string) *push.Notification {
				return &push.Notification{Title: name, Body: "started driving", Thread: "drive:" + uid.String(), Collapse: "drive:" + uid.String(),
					Data: map[string]string{"type": "drive_start", "user_id": uid.String(), "circle_id": circle}}
			})
		}
		s.saveDrive(uid, st)
		return
	}

	if dt > 0 && dt <= 60 {
		st.DistM += geo.Haversine(st.LastLat, st.LastLng, p.Lat, p.Lng)
		if dt <= 6 {
			if a := (speed - st.LastSpeed) / dt; a <= -3.5 || a >= 3.0 {
				st.Risky++
			}
		}
	}
	if speed > geo.DefaultSpeedLimit {
		st.Risky++
	}
	st.MaxSpeed = max(st.MaxSpeed, speed)
	st.LastLat, st.LastLng, st.LastTS, st.LastSpeed = p.Lat, p.Lng, p.TS, speed
	if speed >= driveSpeed {
		st.LastMove = p.TS
	}
	if p.TS.Sub(st.LastMove) > driveStopAfter {
		s.finishDrive(ctx, uid, st)
		s.clearDrive(uid)
		return
	}
	if time.Since(st.SpeedPush) > speedPushEvery && s.speedAlert(ctx, uid, speed) {
		st.SpeedPush = time.Now()
	}
	s.saveDrive(uid, st)
}

// finishDrive announces the end of a drive that was long enough to matter.
func (s *Server) finishDrive(ctx context.Context, uid uuid.UUID, st driveState) {
	s.clearDrive(uid)
	dur := st.LastTS.Sub(st.Start)
	if st.DistM < driveMinDist || dur < driveMinTime {
		return
	}
	km := st.DistM / 1000
	body := fmt.Sprintf("finished a %.1f km drive (%d min)", km, int(dur.Minutes()))
	if st.Risky > 0 {
		body += fmt.Sprintf(", %d risky moment", st.Risky)
		if st.Risky > 1 {
			body += "s"
		}
	}
	data := map[string]any{"distance_m": int(st.DistM), "minutes": int(dur.Minutes()), "max_kmh": int(st.MaxSpeed * 3.6), "risky": st.Risky}
	s.announceDrive(ctx, uid, "drive_end", data, func(name string, circle string) *push.Notification {
		return &push.Notification{Title: name, Body: body, Thread: "drive:" + uid.String(), Collapse: "drive:" + uid.String(),
			Data: map[string]string{"type": "drive_end", "user_id": uid.String(), "circle_id": circle}}
	})
}

// announceDrive tells every circle where the person shares (and is not in a bubble).
func (s *Server) announceDrive(ctx context.Context, uid uuid.UUID, kind string, data map[string]any, note func(name, circle string) *push.Notification) {
	if data == nil {
		data = map[string]any{}
	}
	s.broadcastToSharingCircles(ctx, uid, kind, data, note)
}

// speedAlert reports a fast driver to the admins of circles that set a threshold they exceed.
func (s *Server) speedAlert(ctx context.Context, uid uuid.UUID, speed float64) bool {
	kmh := int(speed * 3.6)
	rows, err := s.DB.Query(ctx, `SELECT c.id, c.speed_alert_kmh FROM circle_members cm JOIN circles c ON c.id=cm.circle_id
		WHERE cm.user_id=$1 AND cm.sharing AND (cm.bubble_until IS NULL OR cm.bubble_until <= now())
		  AND c.speed_alert_kmh IS NOT NULL AND c.speed_alert_kmh < $2`, uid, kmh)
	if err != nil {
		return false
	}
	type hit struct {
		circle uuid.UUID
		limit  int
	}
	var hits []hit
	for rows.Next() {
		var h hit
		if rows.Scan(&h.circle, &h.limit) == nil {
			hits = append(hits, h)
		}
	}
	rows.Close()
	if len(hits) == 0 {
		return false
	}
	name := s.displayName(ctx, uid)
	for _, h := range hits {
		admins, _ := s.circleAdmins(ctx, h.circle)
		var to []uuid.UUID
		for _, a := range admins {
			if a != uid {
				to = append(to, a)
			}
		}
		b, _ := json.Marshal(map[string]any{"kmh": kmh, "limit": h.limit})
		s.DB.Exec(ctx, `INSERT INTO events(circle_id,user_id,kind,data) VALUES($1,$2,'speeding',$3)`, h.circle, uid, b)
		s.deliver(to, nil, &push.Notification{Title: name, Subtitle: "Driving fast", Body: fmt.Sprintf("is driving %d km/h (alert at %d)", kmh, h.limit),
			Thread: "speed:" + uid.String(), Collapse: "speed:" + uid.String(), Data: map[string]string{"type": "speeding", "user_id": uid.String(), "circle_id": h.circle.String()}}, false)
	}
	return true
}

// sweepDrives ends drives whose phone went quiet. The scheduler calls it every minute.
func (s *Server) sweepDrives(ctx context.Context) int {
	rc, cancel := rctx()
	defer cancel()
	cutoff := time.Now().Add(-driveStaleAfter).Unix()
	ids, err := s.Redis.ZRangeByScore(rc, driveZSet, redisRange("-inf", fmt.Sprint(cutoff))).Result()
	if err != nil {
		return 0
	}
	n := 0
	for _, id := range ids {
		uid, err := uuid.Parse(id)
		if err != nil {
			continue
		}
		st := s.loadDrive(uid)
		if st.Active {
			s.finishDrive(ctx, uid, st)
			n++
		}
		s.clearDrive(uid)
	}
	return n
}
