// Package setup has a TestMain with a goroutine of its own.
package setup

import (
	"os"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	done := make(chan bool)
	go serve(done)
	code := m.Run()
	close(done)
	os.Exit(code)
}

func serve(done <-chan bool) {
	for {
		select {
		case <-done:
			return
		case <-time.After(200 * time.Microsecond):
		}
	}
}

func TestOne(t *testing.T) { time.Sleep(time.Millisecond) }
