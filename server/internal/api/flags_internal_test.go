package api

import (
	"testing"

	"github.com/google/uuid"
)

func TestVersionAtLeast(t *testing.T) {
	for _, c := range []struct {
		have, min string
		want      bool
	}{{"0.2.0", "", true}, {"0.10.0", "0.9", true}, {"0.2.0", "0.2.1", false}, {"1.0", "1.0.0", true}, {"", "0.1", false}} {
		if got := versionAtLeast(c.have, c.min); got != c.want {
			t.Errorf("versionAtLeast(%q,%q)=%v", c.have, c.min, got)
		}
	}
}

func TestRolloutIsStableAndRoughlyProportional(t *testing.T) {
	in := 0
	for i := 0; i < 2000; i++ {
		u := uuid.New()
		a := inRollout("x", u, 30)
		if a != inRollout("x", u, 30) {
			t.Fatal("the same person got different answers")
		}
		if a {
			in++
		}
	}
	if in < 450 || in > 750 {
		t.Fatalf("30%% rollout put %d of 2000 in", in)
	}
	if !inRollout("x", uuid.New(), 100) || inRollout("x", uuid.New(), 0) {
		t.Fatal("0 and 100 must be absolute")
	}
}
