package api

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"

	"github.com/google/uuid"
)

// End-to-end encryption. The server keeps only public keys and relays ciphertext: it cannot read an encrypted message.
// It checks two things so that mistakes surface early: that a published message key really is signed by the identity
// it claims, and that an encrypted message includes every current phone in the chat (otherwise the app re-encrypts).

const maxE2EDevices = 5

var deviceIDPattern = regexp.MustCompile(`^[a-f0-9]{16,40}$`)

type e2eDevice struct {
	DeviceID string `json:"device_id"`
	SignPub  string `json:"sign_pub"`
	KeyID    int32  `json:"key_id"`
	Pub      string `json:"pub"`
	Sig      string `json:"sig"`
}

// signedMessageKey is exactly what the phone signs.
func signedMessageKey(device string, id int32, pub string) []byte {
	return []byte("within-msgkey|" + device + "|" + strconv.Itoa(int(id)) + "|" + pub)
}

func (s *Server) publishKeys(w http.ResponseWriter, r *http.Request) error {
	var in e2eDevice
	if err := decode(w, r, &in); err != nil {
		return err
	}
	sign, e1 := base64.StdEncoding.DecodeString(in.SignPub)
	pub, e2 := base64.StdEncoding.DecodeString(in.Pub)
	sig, e3 := base64.StdEncoding.DecodeString(in.Sig)
	if !deviceIDPattern.MatchString(in.DeviceID) || e1 != nil || e2 != nil || e3 != nil || len(sign) != ed25519.PublicKeySize || len(pub) != 32 || in.KeyID < 1 ||
		!ed25519.Verify(sign, signedMessageKey(in.DeviceID, in.KeyID, in.Pub), sig) {
		return bad("those keys are not valid")
	}
	me := userID(r)
	sid, _ := r.Context().Value(keySession).(uuid.UUID)
	ctx := r.Context()
	var before string
	s.DB.QueryRow(ctx, `SELECT sign_pub||':'||pub FROM e2e_devices WHERE user_id=$1 AND device_id=$2`, me, in.DeviceID).Scan(&before)
	if _, err := s.DB.Exec(ctx, `INSERT INTO e2e_devices(user_id,device_id,session_id,sign_pub,key_id,pub,sig) VALUES($1,$2,$3,$4,$5,$6,$7)
		ON CONFLICT (user_id,device_id) DO UPDATE SET session_id=$3, sign_pub=$4, key_id=$5, pub=$6, sig=$7, updated_at=now()`,
		me, in.DeviceID, sid, in.SignPub, in.KeyID, in.Pub, in.Sig); err != nil {
		return err
	}
	// an old sign-in on the same phone, or more phones than anyone uses, must not keep receiving
	if _, err := s.DB.Exec(ctx, `DELETE FROM e2e_devices WHERE user_id=$1 AND device_id<>$2 AND (session_id=$3 OR device_id NOT IN
		(SELECT device_id FROM e2e_devices WHERE user_id=$1 ORDER BY updated_at DESC LIMIT $4))`, me, in.DeviceID, sid, maxE2EDevices); err != nil {
		return err
	}
	if before != in.SignPub+":"+in.Pub { // tell everyone who encrypts to this person to fetch again
		rows, err := s.DB.Query(ctx, `SELECT DISTINCT b.user_id FROM room_members a JOIN room_members b ON a.room_id=b.room_id WHERE a.user_id=$1`, me)
		if err == nil {
			var mates []uuid.UUID
			for rows.Next() {
				var u uuid.UUID
				if rows.Scan(&u) == nil {
					mates = append(mates, u)
				}
			}
			rows.Close()
			s.deliver(mates, &frame{T: "e2e_keys", U: &me}, nil, false)
		}
	}
	w.WriteHeader(204)
	return nil
}

// activeDevicesSQL lists the phones of a room's members that are still signed in.
const activeDevicesSQL = `SELECT rm.user_id, d.device_id, d.sign_pub, d.key_id, d.pub, d.sig FROM room_members rm
	LEFT JOIN (SELECT d.* FROM e2e_devices d JOIN sessions s ON s.id=d.session_id AND NOT s.revoked AND s.expires_at>now()) d ON d.user_id=rm.user_id
	WHERE rm.room_id=$1`

func (s *Server) roomDevices(ctx context.Context, room uuid.UUID) (map[uuid.UUID][]e2eDevice, error) {
	rows, err := s.DB.Query(ctx, activeDevicesSQL, room)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[uuid.UUID][]e2eDevice{}
	for rows.Next() {
		var u uuid.UUID
		var id, sign, pub, sig *string
		var key *int32
		if err := rows.Scan(&u, &id, &sign, &key, &pub, &sig); err != nil {
			return nil, err
		}
		if _, ok := out[u]; !ok {
			out[u] = []e2eDevice{}
		}
		if id != nil {
			out[u] = append(out[u], e2eDevice{DeviceID: *id, SignPub: *sign, KeyID: *key, Pub: *pub, Sig: *sig})
		}
	}
	return out, rows.Err()
}

func (s *Server) roomKeys(w http.ResponseWriter, r *http.Request) error {
	room, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	if ok, err := s.isRoomMember(r.Context(), room, userID(r)); err != nil {
		return err
	} else if !ok {
		return forbidden()
	}
	devices, err := s.roomDevices(r.Context(), room)
	if err != nil {
		return err
	}
	writeJSON(w, 200, devices)
	return nil
}

type envelope struct {
	V int                        `json:"v"`
	C string                     `json:"c"`
	W map[string]json.RawMessage `json:"w"`
}

// coversRoom rejects an encrypted message that some member's current phone could not read.
func (s *Server) coversRoom(ctx context.Context, room uuid.UUID, raw json.RawMessage) error {
	var env envelope
	if json.Unmarshal(raw, &env) != nil || env.V != 1 || env.C == "" || len(env.W) == 0 {
		return bad("bad encrypted message")
	}
	devices, err := s.roomDevices(ctx, room)
	if err != nil {
		return err
	}
	for _, list := range devices {
		for _, d := range list {
			if _, ok := env.W[d.DeviceID]; !ok {
				return conflict("keys_changed")
			}
		}
	}
	return nil
}
