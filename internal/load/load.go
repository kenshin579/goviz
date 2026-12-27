// Package load reads a trace file into everything the views need.
package load

import (
	"io"

	"github.com/kenshin579/goviz/internal/model"
	"github.com/kenshin579/goviz/internal/naming"
	"github.com/kenshin579/goviz/internal/parse"
	"github.com/kenshin579/goviz/internal/runs"
	"github.com/kenshin579/goviz/internal/source"
)

// Trace reads the trace from r. It takes the source of the traced program from read, and
// what is not there from below folder, unless that is "".
func Trace(r io.Reader, read source.Reader, folder string) (*model.TraceSummary, error) {
	sum, err := parse.Parse(r)
	if err != nil {
		return nil, err
	}
	read = source.Once(read)
	if folder != "" {
		if read, err = source.Under(folder, sum.Stacks, read); err != nil {
			return nil, err
		}
		read = source.Once(read)
	}
	source.Fill(sum, read)
	runs.Find(sum)
	naming.Name(sum, read)
	return sum, nil
}
