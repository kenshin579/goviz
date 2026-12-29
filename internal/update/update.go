// Package update finds out whether there is a newer release of the app.
package update

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"golang.org/x/mod/semver"
)

// latest is where GitHub describes the newest release that is neither a draft nor a
// pre-release.
const latest = "https://api.github.com/repos/kenshin579/goviz/releases/latest"

// Newer returns the version of the latest release, such as "v0.4.0", or "" when that is not
// newer than current.
func Newer(ctx context.Context, current string) (string, error) {
	return newer(ctx, latest, current)
}

func newer(ctx context.Context, url, current string) (string, error) {
	// Any release would be newer than what is no version.
	if !semver.IsValid(current) {
		return "", fmt.Errorf("the app has no version: %q", current)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "GoViz")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("latest release: %s", resp.Status)
	}
	var release struct {
		TagName string `json:"tag_name"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&release); err != nil {
		return "", fmt.Errorf("latest release: %w", err)
	}
	if !semver.IsValid(release.TagName) {
		return "", fmt.Errorf("the latest release has no version: %q", release.TagName)
	}
	if semver.Compare(release.TagName, current) <= 0 {
		return "", nil
	}
	return release.TagName, nil
}
