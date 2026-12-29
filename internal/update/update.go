// Package update finds out whether there is a newer release of the app, and puts it in place
// of the running one.
package update

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"runtime"
	"slices"
	"strings"

	"golang.org/x/mod/semver"
)

// latest is where GitHub describes the newest release that is neither a draft nor a
// pre-release.
const latest = "https://api.github.com/repos/kenshin579/goviz/releases/latest"

// Release is a release of the app on GitHub.
type Release struct {
	Version string  `json:"tag_name"` // such as "v0.4.0"
	Assets  []asset `json:"assets"`
}

type asset struct {
	Name   string `json:"name"`
	Size   int64  `json:"size"`
	URL    string `json:"browser_download_url"`
	Digest string `json:"digest"` // as in sha256:50db37…, can be missing
}

// Newer returns the latest release, or nil when that is not newer than current.
func Newer(ctx context.Context, current string) (*Release, error) {
	return newer(ctx, latest, current)
}

func newer(ctx context.Context, url, current string) (*Release, error) {
	// Any release would be newer than what is no version.
	if !semver.IsValid(current) {
		return nil, fmt.Errorf("the app has no version: %q", current)
	}
	resp, err := get(ctx, url, "application/vnd.github+json")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var r Release
	if err := json.NewDecoder(resp.Body).Decode(&r); err != nil {
		return nil, fmt.Errorf("latest release: %w", err)
	}
	if !semver.IsValid(r.Version) {
		return nil, fmt.Errorf("the latest release has no version: %q", r.Version)
	}
	if semver.Compare(r.Version, current) <= 0 {
		return nil, nil
	}
	return &r, nil
}

// get asks for url. The caller closes the body.
func get(ctx context.Context, url, accept string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", accept)
	req.Header.Set("User-Agent", "GoViz")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("%s: %s", url, resp.Status)
	}
	return resp, nil
}

// app returns the zip with the app for this computer. There is none for others than what the
// release workflow builds for, and while that still uploads it.
func (r *Release) app() (asset, bool) {
	end := fmt.Sprintf("-%s-%s.zip", runtime.GOOS, runtime.GOARCH)
	i := slices.IndexFunc(r.Assets, func(a asset) bool {
		return strings.HasSuffix(a.Name, end) && strings.HasPrefix(a.Digest, sha)
	})
	if i < 0 {
		return asset{}, false
	}
	return r.Assets[i], true
}

// Installable says whether Install has something to install.
func (r *Release) Installable() bool {
	_, ok := r.app()
	return ok
}
