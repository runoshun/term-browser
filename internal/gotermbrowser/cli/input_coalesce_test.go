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

func TestCoalesceNormalInputSkipsMouseMode(t *testing.T) {
	application := app{mouseMode: true, options: DefaultOptions()}
	inputs := bufferedInputs(terminal.Input{Key: "k"})
	input, batch := application.coalesceNormalInput(terminal.Input{Key: "j"}, inputs)
	if batch != nil {
		t.Fatalf("expected no batch while in mouse mode, got %+v", batch)
	}
	if input.Key != "j" {
		t.Fatalf("expected first input to be preserved, got %+v", input)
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

func TestCoalesceMouseModeInputAggregatesMovement(t *testing.T) {
	application := testMouseModeApp()
	inputs := bufferedInputs(
		terminal.Input{Key: "j"},
		terminal.Input{Key: "ArrowRight"},
	)
	_, batch := application.coalesceMouseModeInput(terminal.Input{Key: "h"}, inputs)
	if batch == nil {
		t.Fatal("expected mouse movement batch")
	}
	if batch.deltaX != 0 || batch.deltaY != 20 {
		t.Fatalf("unexpected mouse movement batch: %+v", batch)
	}
}

func TestCoalesceMouseModeInputKeepsNextActionPending(t *testing.T) {
	application := testMouseModeApp()
	inputs := bufferedInputs(terminal.Input{Key: "Enter"})
	_, batch := application.coalesceMouseModeInput(terminal.Input{Key: "j"}, inputs)
	if batch == nil || batch.deltaY != 20 {
		t.Fatalf("expected mouse movement batch, got %+v", batch)
	}
	if application.pendingInput == nil || application.pendingInput.Key != "Enter" {
		t.Fatalf("expected Enter to be pending, got %+v", application.pendingInput)
	}
}

func TestMouseModeLeftClickMovesVirtualMouse(t *testing.T) {
	application := testMouseModeApp()
	if err := application.handleMouseModeMouse(terminal.Mouse{Action: "press", Button: "left", X: 3, Y: 4}); err != nil {
		t.Fatal(err)
	}
	if !application.virtualMouse.Active || !application.virtualMouse.Dirty {
		t.Fatalf("expected active dirty virtual mouse, got %+v", application.virtualMouse)
	}
	if application.virtualMouse.X != 25 || application.virtualMouse.Y != 50 {
		t.Fatalf("unexpected virtual mouse position: %+v", application.virtualMouse)
	}
}

func TestVirtualMouseInitializesAndClampsToViewport(t *testing.T) {
	application := app{}
	layout := terminal.Layout{ViewportHeight: 80, ViewportWidth: 120}
	application.ensureVirtualMouse(layout)
	if !application.virtualMouse.Active || application.virtualMouse.X != 60 || application.virtualMouse.Y != 40 {
		t.Fatalf("unexpected initial virtual mouse: %+v", application.virtualMouse)
	}
	application.virtualMouse.X = 999
	application.virtualMouse.Y = -5
	application.ensureVirtualMouse(layout)
	if application.virtualMouse.X != 119 || application.virtualMouse.Y != 0 {
		t.Fatalf("expected clamped virtual mouse, got %+v", application.virtualMouse)
	}
}

func testMouseModeApp() app {
	options := DefaultOptions()
	options.Cols = 10
	options.Rows = 10
	return app{
		mouseMode: true,
		options:   options,
		session:   terminal.NewSession(nil, nil, false),
	}
}

func bufferedInputs(inputs ...terminal.Input) chan terminal.Input {
	channel := make(chan terminal.Input, len(inputs))
	for _, input := range inputs {
		channel <- input
	}
	return channel
}
