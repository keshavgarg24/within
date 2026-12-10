package api

import "testing"

func TestEachAppUsesItsOwnGIFKey(t *testing.T) {
	k := GIFKeys{IOS: "i", Android: "a", Spare: "s"}
	for platform, want := range map[string]string{"ios": "i", "android": "a", "": "s"} {
		if got := k.forPlatform(platform); got != want {
			t.Fatalf("%q used %q, want %q", platform, got, want)
		}
	}
	if got := (GIFKeys{IOS: "i"}).forPlatform("android"); got != "i" {
		t.Fatalf("a platform without a key must fall back, got %q", got)
	}
	if (GIFKeys{}).Any() {
		t.Fatal("no keys means off")
	}
}
