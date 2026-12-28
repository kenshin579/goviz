package main

import "time"

// search asks three servers at once and takes the first answer, three times.
func search() {
	for range 3 {
		first("a", "b", "c")
		work(300 * time.Microsecond)
	}
}

func first(servers ...string) string {
	answers := make(chan string) // with room for three, nobody would be stuck
	for i, server := range servers {
		took := time.Duration(i+1) * 50 * time.Microsecond
		go ask(server, took, answers)
	}
	return <-answers
}

func ask(server string, took time.Duration, answers chan<- string) {
	work(took)
	answers <- server // only the first one gets rid of its answer
}
