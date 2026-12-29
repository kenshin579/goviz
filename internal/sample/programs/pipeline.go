package main

import (
	"strconv"
	"time"
)

// pipeline hands every number from stage to stage. All of them can only go as fast as the
// slowest one, which is square.
func pipeline() {
	numbers := generate(8)
	squares := square(numbers)
	labels := format(squares)
	for range labels {
		work(40 * time.Microsecond)
	}
}

func generate(n int) <-chan int {
	out := make(chan int)
	go func() {
		defer close(out)
		for i := range n {
			work(30 * time.Microsecond)
			out <- i // waits for square
		}
	}()
	return out
}

func square(in <-chan int) <-chan int {
	out := make(chan int)
	go func() {
		defer close(out)
		for v := range in {
			work(150 * time.Microsecond)
			out <- v * v
		}
	}()
	return out
}

func format(in <-chan int) <-chan string {
	out := make(chan string)
	go func() {
		defer close(out)
		for v := range in { // waits for square
			work(60 * time.Microsecond)
			out <- strconv.Itoa(v)
		}
	}()
	return out
}
