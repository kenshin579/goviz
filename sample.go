package main

import (
	"bytes"
	_ "embed"
	"errors"
	"path"
	"runtime"
	"runtime/trace"
	"sync"
	"time"

	"github.com/kenshin579/goviz/internal/model"
	"github.com/kenshin579/goviz/internal/naming"
	"github.com/kenshin579/goviz/internal/parse"
)

// sampleSource is this file. The app runs where its source is not, so it brings along
// what it needs to name the sample's channels and locks.
//
//go:embed sample.go
var sampleSource []byte

// LoadSampleTrace records a small built-in concurrent workload under the tracer
// and parses it in-process, so first-time users can explore the UI without
// bringing their own trace. The workload mixes an unbuffered producer/consumer
// channel (guaranteed rendezvous blocking → channel causal edges) with three
// workers contending on one mutex (→ mutex edges).
func (a *App) LoadSampleTrace() (*model.TraceSummary, error) {
	a.sampleMu.Lock()
	defer a.sampleMu.Unlock()
	var buf bytes.Buffer
	if err := trace.Start(&buf); err != nil {
		return nil, errors.New("Couldn't record the sample trace — please try again.")
	}
	func() {
		defer trace.Stop()
		runSampleWorkload()
	}()
	sum, err := parse.Parse(&buf)
	if err != nil {
		return nil, errors.New(classifyOpenError(err))
	}
	_, file, _, _ := runtime.Caller(0) // as the trace has it
	naming.Name(sum, func(dir string) map[string][]byte {
		if dir != path.Dir(file) {
			return nil
		}
		return map[string][]byte{path.Base(file): sampleSource}
	})
	return sum, nil
}

// runSampleWorkload is deliberately slow (a few ms of sleeps) so the sample
// trace has visible running/blocked spans at playback speed.
func runSampleWorkload() {
	ch := make(chan int) // unbuffered: every send/recv is a rendezvous
	var mu sync.Mutex
	var wg sync.WaitGroup

	wg.Add(2)
	go func() { // producer
		defer wg.Done()
		for i := 0; i < 20; i++ {
			ch <- i
			time.Sleep(200 * time.Microsecond)
		}
		close(ch)
	}()
	go func() { // consumer
		defer wg.Done()
		for range ch {
			time.Sleep(300 * time.Microsecond)
		}
	}()

	wg.Add(3)
	for w := 0; w < 3; w++ {
		go func() { // worker: contend on the mutex while holding it briefly
			defer wg.Done()
			for i := 0; i < 10; i++ {
				mu.Lock()
				time.Sleep(300 * time.Microsecond)
				mu.Unlock()
				time.Sleep(100 * time.Microsecond)
			}
		}()
	}
	wg.Wait()
}
