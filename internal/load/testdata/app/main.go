// Command app records a trace of itself in the file it is given.
package main

import (
	"log"
	"os"
	"runtime/trace"
	"sync"
	"time"

	"example.com/app/pool"
)

func main() {
	f, err := os.Create(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	if err := trace.Start(f); err != nil {
		log.Fatal(err)
	}
	run()
	trace.Stop()
	if err := f.Close(); err != nil {
		log.Fatal(err)
	}
}

func run() {
	jobs := make(chan int)
	go feed(jobs)
	pool.New(3).Run(jobs)

	var wg sync.WaitGroup
	wg.Go(func() { tick() })
	wg.Go(func() {
		time.Sleep(time.Millisecond)
		time.Sleep(time.Millisecond)
	})
	wg.Wait()
}

func feed(jobs chan<- int) {
	for i := range 6 {
		jobs <- i
	}
	close(jobs)
}

func tick() { time.Sleep(time.Millisecond) }
