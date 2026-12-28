package main

import (
	"sync"
	"time"
)

// total starts four goroutines, but most of their work needs the same lock. So they take
// turns, and it hardly gets faster than with one.
func total() {
	var mu sync.Mutex
	var wg sync.WaitGroup
	sum := 0
	for range 4 {
		wg.Go(func() { add(&mu, &sum) })
	}
	wg.Wait()
}

func add(mu *sync.Mutex, sum *int) {
	for range 3 {
		work(40 * time.Microsecond)
		mu.Lock()
		work(100 * time.Microsecond) // everyone else waits for this
		*sum++
		mu.Unlock()
	}
}
