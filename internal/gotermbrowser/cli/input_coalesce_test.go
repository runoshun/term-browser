package cli

import (
	"testing"

	"term-browser/internal/gotermbrowser/terminal"
)

func TestCoalesceNormalInputAggregatesScroll(t *testing.T) {
	application := app{options: DefaultOptions()}
	inputs := bufferedInputs(
		terminal.Input{Key: "j"},
		terminal.Input{Key: "k"},
		terminal.Input{Key: "l"},
	)
	_, batch := application.coalesceNormalInput(terminal.Input{Key: "j"}, inputs)
	if batch == nil {
		t.Fatal("expected normal scroll batch")
	}
	if batch.scrollY != application.options.KeyScrollPixels || batch.scrollX != application.options.KeyScrollPixels {
		t.Fatalf("unexpected scroll batch: %+v", batch)
	}
}

func TestCoalesceNormalInputPrioritizesStateChangingKey(t *testing.T) {
	application := app{options: DefaultOptions()}
	inputs := bufferedInputs(
		terminal.Input{Key: "o"},
		terminal.Input{Key: "a", Text: "a", IsText: true},
	)
	input, batch := application.coalesceNormalInput(terminal.Input{Key: "j"}, inputs)
	if batch != nil {
		t.Fatalf("expected pending state key to win, got batch %+v", batch)
	}
	if input.Key != "o" {
		t.Fatalf("expected address key to win, got %+v", input)
	}
	select {
	case next := <-inputs:
		if next.Key != "a" {
			t.Fatalf("expected text input to remain queued, got %+v", next)
		}
	default:
		t.Fatal("expected later text input to remain queued")
	}
}

func TestCoalesceNormalInputSkipsNonNormalModes(t *testing.T) {
	application := app{addressEdit: &terminal.AddressEdit{}, options: DefaultOptions()}
	inputs := bufferedInputs(terminal.Input{Key: "k"})
	input, batch := application.coalesceNormalInput(terminal.Input{Key: "j"}, inputs)
	if batch != nil {
		t.Fatalf("expected no batch while editing address, got %+v", batch)
	}
	if input.Key != "j" {
		t.Fatalf("expected first input to be preserved, got %+v", input)
	}
	select {
	case next := <-inputs:
		if next.Key != "k" {
			t.Fatalf("expected queued input to remain untouched, got %+v", next)
		}
	default:
		t.Fatal("expected queued input to remain untouched")
	}
}

func TestCoalesceNormalInputAggregatesWheel(t *testing.T) {
	application := app{options: DefaultOptions()}
	inputs := bufferedInputs(terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelUp"}})
	_, batch := application.coalesceNormalInput(
		terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelDown"}},
		inputs,
	)
	if batch == nil {
		t.Fatal("expected normal wheel batch")
	}
	if batch.scrollY != 0 {
		t.Fatalf("expected opposite wheel events to cancel, got %+v", batch)
	}
}

func bufferedInputs(inputs ...terminal.Input) chan terminal.Input {
	channel := make(chan terminal.Input, len(inputs))
	for _, input := range inputs {
		channel <- input
	}
	return channel
}
