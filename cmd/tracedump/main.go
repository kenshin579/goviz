// Command tracedump parses a Go execution trace and prints the normalized
// goviz summary as indented JSON. Usage: tracedump <trace.out>
package main

import (
	"encoding/json"
	"fmt"
	"os"

	"github.com/kenshin579/goviz/internal/naming"
	"github.com/kenshin579/goviz/internal/parse"
)

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: tracedump <trace.out>")
		os.Exit(2)
	}
	f, err := os.Open(os.Args[1])
	if err != nil {
		fmt.Fprintf(os.Stderr, "open: %v\n", err)
		os.Exit(1)
	}
	defer f.Close()

	sum, err := parse.Parse(f)
	if err != nil {
		fmt.Fprintf(os.Stderr, "parse: %v\n", err)
		os.Exit(1)
	}
	naming.Name(sum, naming.Disk)
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	if err := enc.Encode(sum); err != nil {
		fmt.Fprintf(os.Stderr, "encode: %v\n", err)
		os.Exit(1)
	}
}
