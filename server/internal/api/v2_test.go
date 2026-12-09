package api_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

type memberView struct {
	User     struct{ ID uuid.UUID } `json:"user"`
	Location *struct {
		Lat      float64 `json:"lat"`
		Accuracy float64 `json:"accuracy"`
	} `json:"location"`
	Since *time.Time `json:"since"`
	Place *struct {
		Name string `json:"name"`
	} `json:"place"`
	PlaceAlerts bool `json:"place_alerts"`
	Bubble      *struct {
		Radius float64 `json:"radius"`
	} `json:"bubble"`
}

type segView struct {
	Type      string  `json:"type"`
	DistanceM float64 `json:"distance_m"`
}

func family(t *testing.T, e *env) (a, b *user, cid string) {
	a, b = e.register("asha"), e.register("bina")
	cid, code := a.circle("Family")
	b.mustCall("POST", "/v1/circles/join", map[string]string{"code": code}, 200, nil)
	return
}

func member(t *testing.T, viewer *user, cid string, id uuid.UUID) memberView {
	t.Helper()
	var ms []memberView
	viewer.mustCall("GET", "/v1/circles/"+cid+"/members", nil, 200, &ms)
	for _, m := range ms {
		if m.User.ID == id {
			return m
		}
	}
	t.Fatal("member not listed")
	return memberView{}
}

// a drive of about 3 km ending a few seconds ago
func drive(u *user) {
	start := time.Now().Add(-5 * time.Minute)
	pts := []any{}
	for i := 0; i <= 40; i++ {
		p := point(28.6+float64(i)*75/111320, 77.2, start.Add(time.Duration(i*5)*time.Second))
		p["speed"] = 15
		pts = append(pts, p)
	}
	u.mustCall("POST", "/v1/location", map[string]any{"points": pts}, 200, nil)
}

func TestTimelineAndDrivingRespectVisibility(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	drive(a)
	q := "/v1/users/" + a.id.String() + "/timeline"
	var segs []segView
	b.mustCall("GET", q, nil, 200, &segs)
	if len(segs) != 1 || segs[0].Type != "drive" || segs[0].DistanceM < 2500 {
		t.Fatalf("segments %+v", segs)
	}
	week := "/v1/circles/" + cid + "/driving?start=" + time.Now().Add(-24*time.Hour).UTC().Format(time.RFC3339)
	var rep []struct {
		UserID uuid.UUID `json:"user_id"`
		Week   struct {
			Drives int `json:"drives"`
		} `json:"week"`
	}
	b.mustCall("GET", week, nil, 200, &rep)
	if len(rep) != 2 || rep[0].Week.Drives != 1 {
		t.Fatalf("report %+v", rep)
	}

	stranger := e.register("mallory")
	if c := stranger.call("GET", q, nil, nil); c != 404 {
		t.Fatalf("stranger timeline %d", c)
	}
	if c := stranger.call("GET", week, nil, nil); c != 403 {
		t.Fatalf("stranger report %d", c)
	}
	// someone who joins afterwards sees nothing of the earlier drive
	var circles []struct {
		InviteCode string `json:"invite_code"`
	}
	a.mustCall("GET", "/v1/circles", nil, 200, &circles)
	late := e.register("lata")
	late.mustCall("POST", "/v1/circles/join", map[string]string{"code": circles[0].InviteCode}, 200, nil)
	segs = nil
	late.mustCall("GET", q, nil, 200, &segs)
	if len(segs) != 0 {
		t.Fatalf("late joiner sees %+v", segs)
	}
}

func TestMembersCarryPlaceAndSince(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	a.mustCall("POST", "/v1/circles/"+cid+"/places", map[string]any{"name": "Home", "icon": "home", "lat": 28.6, "lng": 77.2, "radius": 200}, 201, nil)
	// a point from before bina joined must not reveal an earlier "since"
	old := time.Now().Add(-time.Hour)
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6, 77.2, old)}}, 200, nil)
	if m := member(t, b, cid, a.id); time.Since(*m.Since) > time.Minute {
		t.Fatalf("since predates the viewer joining: %v", m.Since)
	}
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6001, 77.2, time.Now())}}, 200, nil)
	first := *member(t, a, cid, a.id).Since
	m := member(t, b, cid, a.id)
	if m.Place == nil || m.Place.Name != "Home" || m.Since == nil || first.Sub(old).Abs() > time.Second {
		t.Fatalf("member %+v", m)
	}
	// moving far away starts a new stay
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.65, 77.2, time.Now().Add(time.Minute))}}, 200, nil)
	m = member(t, a, cid, a.id)
	if m.Place != nil || m.Since.Sub(first) < 30*time.Second {
		t.Fatalf("after moving %+v", m)
	}
}

func TestBubbleHidesPreciseLocationAndSOSPopsIt(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	a.mustCall("PUT", "/v1/circles/"+cid+"/bubble", map[string]any{"minutes": 60, "radius": 2000, "lat": 28.5, "lng": 77.0}, 204, nil)
	ws := e.dialWS(b.access)
	defer ws.CloseNow()
	drive(a)
	m := member(t, b, cid, a.id)
	if m.Bubble == nil || m.Location == nil || m.Location.Lat != 28.5 || m.Location.Accuracy != 2000 {
		t.Fatalf("bubble not applied %+v", m)
	}
	var segs []segView
	b.mustCall("GET", "/v1/users/"+a.id.String()+"/timeline", nil, 200, &segs)
	var hist []any
	b.mustCall("GET", "/v1/users/"+a.id.String()+"/history", nil, 200, &hist)
	if len(segs) != 0 || len(hist) != 0 {
		t.Fatalf("bubbled points visible: %d %d", len(segs), len(hist))
	}
	if own := member(t, a, cid, a.id); own.Location.Lat == 28.5 {
		t.Fatal("the owner should see their real position")
	}
	a.mustCall("POST", "/v1/circles/"+cid+"/sos", map[string]any{}, 204, nil)
	if m = member(t, b, cid, a.id); m.Bubble != nil || m.Location.Lat == 28.5 {
		t.Fatalf("SOS should pop the bubble %+v", m)
	}
}

func TestWatchRequiresVisibility(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	stranger := e.register("mallory")
	if c := stranger.call("POST", "/v1/users/"+a.id.String()+"/watch", nil, nil); c != 404 {
		t.Fatalf("stranger watch %d", c)
	}
	var r struct {
		Watched bool `json:"watched"`
	}
	b.mustCall("POST", "/v1/users/"+a.id.String()+"/watch", nil, 204, nil)
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6, 77.2, time.Now())}}, 200, &r)
	if !r.Watched {
		t.Fatal("the phone was not told it is being watched")
	}
}

func TestMutedPlaceAlertsSendNoPush(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	a.mustCall("POST", "/v1/circles/"+cid+"/places", map[string]any{"name": "Gym", "lat": 28.6, "lng": 77.2, "radius": 100}, 201, nil)
	b.mustCall("PUT", "/v1/users/"+a.id.String()+"/alerts", map[string]any{"place_alerts": false}, 204, nil)
	if member(t, b, cid, a.id).PlaceAlerts {
		t.Fatal("mute not reported")
	}
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.7, 77.2, time.Now().Add(-time.Minute))}}, 200, nil)
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6, 77.2, time.Now())}}, 200, nil)
	e.srv.Wait()
	if e.push.has("arrived at Gym") {
		t.Fatal("muted viewer was pushed")
	}
}

func TestJourneyEndsOnArrival(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6, 77.2, time.Now().Add(-time.Minute))}}, 200, nil)
	a.mustCall("POST", "/v1/circles/"+cid+"/journeys", map[string]any{"name": "Office", "lat": 28.65, "lng": 77.2, "eta_seconds": 900}, 201, nil)
	var js []map[string]any
	b.mustCall("GET", "/v1/circles/"+cid+"/journeys", nil, 200, &js)
	if len(js) != 1 {
		t.Fatalf("journeys %v", js)
	}
	if c := b.call("DELETE", "/v1/journeys/"+js[0]["id"].(string), nil, nil); c != 404 {
		t.Fatalf("someone else ended the journey: %d", c)
	}
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.65, 77.2, time.Now())}}, 200, nil)
	eventually(t, "arrival push", func() bool { return e.push.has("arrived at Office") })
	js = nil
	b.mustCall("GET", "/v1/circles/"+cid+"/journeys", nil, 200, &js)
	if len(js) != 0 {
		t.Fatalf("journey still active %v", js)
	}
}

func TestPetsAndGatheringsAreCircleOnly(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	stranger := e.register("mallory")
	var pet, ev struct {
		ID string `json:"id"`
	}
	a.mustCall("POST", "/v1/circles/"+cid+"/pets", map[string]any{"name": "Coco", "species": "dog"}, 201, &pet)
	a.mustCall("POST", "/v1/circles/"+cid+"/gatherings", map[string]any{"title": "Dinner", "starts_at": time.Now().Add(time.Hour)}, 201, &ev)
	b.mustCall("POST", "/v1/pets/"+pet.ID+"/care", map[string]any{"kind": "walk"}, 204, nil)
	var pets []struct {
		Care []any `json:"care"`
	}
	a.mustCall("GET", "/v1/circles/"+cid+"/pets", nil, 200, &pets)
	if len(pets) != 1 || len(pets[0].Care) != 1 {
		t.Fatalf("pets %+v", pets)
	}
	for _, req := range []struct{ m, p string }{
		{"GET", "/v1/circles/" + cid + "/pets"}, {"GET", "/v1/circles/" + cid + "/gatherings"},
		{"POST", "/v1/pets/" + pet.ID + "/care"}, {"DELETE", "/v1/pets/" + pet.ID}, {"DELETE", "/v1/gatherings/" + ev.ID},
	} {
		if c := stranger.call(req.m, req.p, map[string]any{"kind": "walk"}, nil); c != 403 && c != 404 {
			t.Fatalf("%s %s allowed: %d", req.m, req.p, c)
		}
	}
}

func TestActivityTokenValidation(t *testing.T) {
	e := newEnv(t)
	a := e.register("asha")
	a.mustCall("PUT", "/v1/me/activity-token", map[string]any{"token": strings.Repeat("ab", 32), "kind": "start"}, 204, nil)
	if c := a.call("PUT", "/v1/me/activity-token", map[string]any{"token": "../../x", "kind": "start"}, nil); c != 400 {
		t.Fatalf("bad token accepted: %d", c)
	}
}

func TestPhoneIsOnlyForCircleMembers(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	a.mustCall("PATCH", "/v1/me", map[string]any{"phone": "+91 98765 43210"}, 200, nil)
	if c := a.call("PATCH", "/v1/me", map[string]any{"phone": "call me"}, nil); c != 400 {
		t.Fatalf("bad phone accepted: %d", c)
	}
	var ms []struct {
		User struct {
			Phone string `json:"phone"`
		} `json:"user"`
	}
	b.mustCall("GET", "/v1/circles/"+cid+"/members", nil, 200, &ms)
	if ms[0].User.Phone != "+91 98765 43210" {
		t.Fatalf("member cannot call: %+v", ms)
	}
	var pub map[string]any
	b.mustCall("GET", "/v1/users/"+a.id.String(), nil, 200, &pub)
	if pub["phone"] != nil {
		t.Fatalf("public profile leaks the phone: %v", pub)
	}
}

func TestBubbleCoversCheckInAndJourney(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	a.mustCall("PUT", "/v1/circles/"+cid+"/bubble", map[string]any{"minutes": 60, "radius": 2000, "lat": 28.5, "lng": 77.0}, 204, nil)
	a.mustCall("POST", "/v1/circles/"+cid+"/checkin", map[string]any{"lat": 28.6, "lng": 77.2, "message": "ok"}, 204, nil)
	var events []struct {
		Kind string         `json:"kind"`
		Data map[string]any `json:"data"`
	}
	b.mustCall("GET", "/v1/circles/"+cid+"/events", nil, 200, &events)
	for _, ev := range events {
		if ev.Kind == "checkin" && ev.Data["lat"] != nil {
			t.Fatalf("check-in leaked the position: %v", ev.Data)
		}
	}
	if c := a.call("POST", "/v1/circles/"+cid+"/journeys", map[string]any{"name": "Office", "lat": 28.65, "lng": 77.2}, nil); c != 400 {
		t.Fatalf("journey while bubbled: %d", c)
	}
}

func TestPushStartedActivityKeepsItsSubject(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	a.mustCall("POST", "/v1/circles/"+cid+"/sos", map[string]any{}, 204, nil)
	tok := strings.Repeat("cd", 32)
	b.mustCall("PUT", "/v1/me/activity-token", map[string]any{"token": tok, "kind": "update"}, 204, nil)
	b.mustCall("PUT", "/v1/me/activity-token", map[string]any{"token": tok, "kind": "update"}, 204, nil)
	var ref string
	if err := e.db.QueryRow(context.Background(), `SELECT ref FROM activity_tokens WHERE token=$1`, tok).Scan(&ref); err != nil || ref != a.id.String() {
		t.Fatalf("ref %q %v", ref, err)
	}
}
