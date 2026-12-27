// Package pool does jobs in several goroutines.
package pool

import (
	"sync"
	"time"
)

// Pool is a number of workers.
type Pool struct {
	size int
	wg   sync.WaitGroup
}

// New returns a pool of size workers.
func New(size int) *Pool { return &Pool{size: size} }

// Run does all jobs and returns when none is left.
func (p *Pool) Run(jobs <-chan int) {
	for range p.size {
		p.wg.Add(1)
		go p.work(jobs)
	}
	p.wg.Wait()
}

func (p *Pool) work(jobs <-chan int) {
	defer p.wg.Done()
	for range jobs {
		time.Sleep(100 * time.Microsecond)
	}
}

// Later returns a channel that gets a value after d.
func Later(d time.Duration) <-chan bool {
	done := make(chan bool)
	go func() {
		time.Sleep(d)
		done <- true
	}()
	return done
}
