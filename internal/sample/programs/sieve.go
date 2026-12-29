package main

// primes finds the first six primes.
func primes() {
	numbers := make(chan int)
	go count(numbers)
	sift(numbers, 6)
}

func count(out chan<- int) {
	for i := 2; ; i++ {
		out <- i
	}
}

// sift takes the first number, which is a prime. Of the others, a new filter only lets
// through what is no multiple of it, and the first of those is the next prime. So there
// are more and more goroutines, one behind the other.
func sift(in <-chan int, more int) {
	prime := <-in
	if more == 1 {
		return
	}
	out := make(chan int)
	go filter(in, out, prime)
	sift(out, more-1)
}

func filter(in <-chan int, out chan<- int, prime int) {
	for {
		if i := <-in; i%prime != 0 {
			out <- i
		}
	}
}
