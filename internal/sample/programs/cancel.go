package main

import (
	"context"
	"sync"
	"time"
)

// collect takes seven values and then tells everyone to stop.
func collect() {
	ctx, cancel := context.WithCancel(context.Background())
	values := make(chan int)
	var wg sync.WaitGroup
	for id := range 3 {
		wg.Go(func() { send(ctx, values, id) })
	}
	for range 7 {
		<-values
		work(40 * time.Microsecond)
	}
	cancel() // wakes those that wait in the select below
	wg.Wait()
}

func send(ctx context.Context, values chan<- int, id int) {
	for {
		work(60 * time.Microsecond)
		select {
		case values <- id:
		case <-ctx.Done():
			return
		}
	}
}
