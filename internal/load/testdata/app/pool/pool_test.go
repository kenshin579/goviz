package pool

import (
	"testing"
	"time"
)

func TestRun(t *testing.T) {
	jobs := make(chan int)
	go func() {
		jobs <- 1
		jobs <- 2
		close(jobs)
	}()
	New(2).Run(jobs)
}

func TestCases(t *testing.T) {
	for _, name := range []string{"short", "long"} {
		t.Run(name, func(t *testing.T) { <-Later(time.Millisecond) })
	}
	t.Run("last", func(t *testing.T) { <-Later(time.Millisecond) })
}

func TestParallelA(t *testing.T) {
	t.Parallel()
	<-Later(2 * time.Millisecond)
}

func TestParallelB(t *testing.T) {
	t.Parallel()
	<-Later(2 * time.Millisecond)
}

func TestNothing(t *testing.T) {}
