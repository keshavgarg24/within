package mail

import (
	"os"
	"testing"
)

// MAIL_PREVIEW=/some/folder go test ./internal/mail writes every email as a page, to look at in a browser.
func TestWritePreviews(t *testing.T) {
	dir := os.Getenv("MAIL_PREVIEW")
	if dir == "" {
		t.Skip("set MAIL_PREVIEW to a folder")
	}
	for _, n := range Names() {
		r, err := Render(n, map[string]any{"Name": "Asha", "Code": "482913", "Email": "asha@example.com", "From": "Ravi", "Circle": "Family", "AppURL": "file://" + dir,
			"UnsubURL": "https://example.com/u", "Title": "Happy Diwali", "Body": "May your home be bright and your people close.", "Summary": "4 trips, no hard braking.", "DueDate": "18 December", "DaysLeft": 3, "Device": "Pixel 9", "When": "11 Dec 2026, 10:04 UTC", "Decision": "approved"})
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(dir+"/"+n+".html", []byte(r.HTML), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}
