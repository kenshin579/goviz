package main

import (
	_ "embed"
	"encoding/json"
)

// localBuild is the version in wails.json. The release workflow puts the one of the tag there
// before it builds the app.
const localBuild = "v0.0.0"

//go:embed wails.json
var config []byte

// versionIn returns the version of the app from its wails.json, such as "v0.3.0".
func versionIn(config []byte) string {
	var c struct {
		Info struct {
			ProductVersion string `json:"productVersion"`
		} `json:"info"`
	}
	if err := json.Unmarshal(config, &c); err != nil {
		return ""
	}
	return "v" + c.Info.ProductVersion
}
