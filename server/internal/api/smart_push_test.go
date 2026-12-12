package api_test

import (
	"context"
	"testing"
	"time"
)

// The marketing nudge is rare, personal and respects the person: one a day at most, only at their time of day, never twice
// the same, and not at all once they switch "News and tips" off.
func TestSmartPushIsRareAndRespectsChoices(t *testing.T) {
	e := newEnv(t)
	u := e.register("nia")
	off := e.register("omar")
	ctx := context.Background()
	for _, id := range []any{u.id, off.id} {
		e.db.Exec(ctx, `UPDATE users SET created_at=now()-interval '3 days', last_seen_at=now()-interval '1 day' WHERE id=$1`, id)
	}
	e.db.Exec(ctx, `INSERT INTO notification_prefs(user_id,category,push,email) VALUES($1,'announcements',false,true) ON CONFLICT (user_id,category) DO UPDATE SET push=false`, off.id)

	night := time.Date(2026, 12, 12, 3, 0, 0, 0, time.UTC)
	before := e.push.count()
	if err := e.srv.SmartPushAt(ctx, night); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	if e.push.count() != before {
		t.Fatal("a nudge was sent in the middle of the night")
	}

	// try both parts of the day: each person is due in exactly one of them
	for _, hour := range []int{11, 18} {
		if err := e.srv.SmartPushAt(ctx, time.Date(2026, 12, 12, hour, 0, 0, 0, time.UTC)); err != nil {
			t.Fatal(err)
		}
	}
	eventually(t, "one nudge for the person who wants them", func() bool { return e.push.count() == before+1 })
	time.Sleep(300 * time.Millisecond)
	if e.push.count() != before+1 {
		t.Fatalf("expected exactly one nudge (the other person switched them off), got %d", e.push.count()-before)
	}
	// and not again the same day, or the next
	for _, hour := range []int{11, 18} {
		e.srv.SmartPushAt(ctx, time.Date(2026, 12, 13, hour, 0, 0, 0, time.UTC))
	}
	time.Sleep(300 * time.Millisecond)
	if e.push.count() != before+1 {
		t.Fatal("a second nudge came within a day and a half")
	}
}
