package sample

import (
	"sync"
	"time"
)

// main passes numbers from a producer to a consumer, while three workers take turns
// with one lock.
func main() {
	numbers := make(chan int) // unbuffered: a send waits for its receive
	var mu sync.Mutex
	var wg sync.WaitGroup

	wg.Go(func() { produce(numbers) })
	wg.Go(func() { consume(numbers) })
	for range 3 {
		wg.Go(func() { work(&mu) })
	}
	wg.Wait()
}

func produce(numbers chan<- int) {
	for n := range 5 {
		time.Sleep(200 * time.Microsecond)
		numbers <- n
	}
	close(numbers)
}

func consume(numbers <-chan int) {
	for range numbers {
		time.Sleep(300 * time.Microsecond)
	}
}

func work(mu *sync.Mutex) {
	for range 3 {
		mu.Lock() // only one worker at a time gets past this line
		time.Sleep(300 * time.Microsecond)
		mu.Unlock()
		time.Sleep(100 * time.Microsecond)
	}
}
