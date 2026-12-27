// Command tracedump prints what goviz makes of a Go execution trace as indented JSON.
// Usage: tracedump [-src folder] <trace.out>
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"

	"github.com/kenshin579/goviz/internal/load"
	"github.com/kenshin579/goviz/internal/source"
)

func main() {
	folder := flag.String("src", "", "look below this `folder` for source that is not where the trace says")
	flag.Usage = func() {
		fmt.Fprintln(os.Stderr, "usage: tracedump [-src folder] <trace.out>")
		flag.PrintDefaults()
	}
	flag.Parse()
	if flag.NArg() != 1 {
		flag.Usage()
		os.Exit(2)
	}
	f, err := os.Open(flag.Arg(0))
	if err != nil {
		fmt.Fprintf(os.Stderr, "open: %v\n", err)
		os.Exit(1)
	}
	defer f.Close()

	sum, err := load.Trace(f, source.Disk, *folder)
	if err != nil {
		fmt.Fprintf(os.Stderr, "load: %v\n", err)
		os.Exit(1)
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	if err := enc.Encode(sum); err != nil {
		fmt.Fprintf(os.Stderr, "encode: %v\n", err)
		os.Exit(1)
	}
}
