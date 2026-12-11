package api_test

import (
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestInviteLinksAndAppAssociation(t *testing.T) {
	e := newEnv(t)
	get := func(path string) (int, string) {
		res, err := http.Get(e.ts.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b)
	}
	if c, body := get("/join/AB12CD34"); c != 200 || !strings.Contains(body, "within://join?code=AB12CD34") || !strings.Contains(body, "AB12CD34") {
		t.Fatalf("space link: %d", c)
	}
	if c, body := get("/g/Xy9Zk2"); c != 200 || !strings.Contains(body, "within://join-group?code=Xy9Zk2") {
		t.Fatalf("group link: %d", c)
	}
	// nothing but a plain code is ever written into the page
	if c, _ := get("/join/%22%3E%3Cscript%3E"); c != 404 {
		t.Fatalf("odd code: %d", c)
	}
	if c, body := get("/.well-known/apple-app-site-association"); c != 200 || !strings.Contains(body, "WZJ85J7B92.com.keshavgarg.within") {
		t.Fatalf("apple file: %d", c)
	}
	if c, body := get("/.well-known/assetlinks.json"); c != 200 || !strings.Contains(body, "com.consumer.within") || !strings.Contains(body, "4D:53:96") {
		t.Fatalf("android file: %d", c)
	}
}
