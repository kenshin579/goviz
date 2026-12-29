package update

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestNewer(t *testing.T) {
	const page = `<html>Please log in to this Wi-Fi</html>`
	for _, tc := range []struct {
		name, current string
		status        int
		body          string
		want          string
		fails         bool
	}{
		{"a newer release", "v0.3.0", 200, `{"tag_name":"v0.4.0","draft":false}`, "v0.4.0", false},
		{"ten comes after nine", "v0.9.0", 200, `{"tag_name":"v0.10.0"}`, "v0.10.0", false},
		{"the same", "v0.3.0", 200, `{"tag_name":"v0.3.0"}`, "", false},
		{"an older one, as after a release was withdrawn", "v0.4.0", 200, `{"tag_name":"v0.3.0"}`, "", false},
		{"the app has no version", "v", 200, `{"tag_name":"v0.4.0"}`, "", true},
		{"a tag that is no version", "v0.3.0", 200, `{"tag_name":"nightly"}`, "", true},
		{"no release yet", "v0.3.0", 404, `{"message":"Not Found"}`, "", true},
		{"asked too often", "v0.3.0", 403, `{"message":"API rate limit exceeded"}`, "", true},
		{"somebody else answers", "v0.3.0", 200, page, "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tc.status)
				w.Write([]byte(tc.body))
			}))
			defer srv.Close()
			r, err := newer(t.Context(), srv.URL, tc.current)
			got := ""
			if r != nil {
				got = r.Version
			}
			if got != tc.want || (err != nil) != tc.fails {
				t.Errorf("got %q and error %v, want %q and an error: %v", got, err, tc.want, tc.fails)
			}
		})
	}
}

// Without a network there is an error and no answer, and it does not take longer than ctx.
func TestNewerGivesUp(t *testing.T) {
	stop := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-stop }))
	defer srv.Close()
	defer close(stop)
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	if got, err := newer(ctx, srv.URL, "v0.3.0"); got != nil || err == nil {
		t.Errorf("a server that does not answer: got %v and error %v", got, err)
	}

	gone := httptest.NewServer(nil)
	gone.Close()
	if got, err := newer(t.Context(), gone.URL, "v0.3.0"); got != nil || err == nil {
		t.Errorf("no server: got %v and error %v", got, err)
	}
}
