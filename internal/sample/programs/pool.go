package main

import (
	"sync"
	"time"
)

// pool gives nine jobs to three workers.
func pool() {
	jobs := make(chan int)
	results := make(chan int)
	var mu sync.Mutex
	var wg sync.WaitGroup
	for range 3 {
		wg.Go(func() { worker(jobs, results, &mu) })
	}
	go produce(jobs)
	go func() {
		wg.Wait()
		close(results) // ends the loop below
	}()
	for range results {
		work(30 * time.Microsecond)
	}
}

func produce(jobs chan<- int) {
	for i := range 9 {
		jobs <- i // waits until a worker is free
	}
	close(jobs) // ends the loop of every worker
}

func worker(jobs <-chan int, results chan<- int, mu *sync.Mutex) {
	for j := range jobs {
		work(200 * time.Microsecond)
		mu.Lock() // only one worker at a time gets past this line
		work(80 * time.Microsecond)
		mu.Unlock()
		results <- j * 2
	}
}
