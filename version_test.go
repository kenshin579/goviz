package main

import "testing"

func TestVersion(t *testing.T) {
	if got := versionIn(config); got != localBuild {
		t.Errorf("wails.json has %q, but only the release workflow may set a version there", got)
	}
	if got := versionIn([]byte(`{"name":"GoViz","info":{"productVersion":"0.4.0"}}`)); got != "v0.4.0" {
		t.Errorf("version of a release: %q", got)
	}
	// Such an app must not take every release for a newer one, see update.Newer.
	if got := versionIn([]byte(`{`)); got != "" {
		t.Errorf("version from a broken file: %q", got)
	}
}

func TestLocalBuildDoesNotLookForUpdates(t *testing.T) {
	if v := NewApp().Version(); v != "" {
		t.Errorf("a local build says it is %q", v)
	}
	if u, err := NewApp().CheckForUpdate(); u != nil || err != nil {
		t.Errorf("got %+v and error %v", u, err)
	}
}
