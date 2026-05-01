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
	application = app{keyboardMode: true, options: DefaultOptions()}
	inputs = bufferedInputs(terminal.Input{Key: "k"})
	input, batch = application.coalesceNormalInput(terminal.Input{Key: "j"}, inputs)
	if batch != nil {
		t.Fatalf("expected no batch while keyboard navigation is enabled, got %+v", batch)
	}
	if input.Key != "j" {
		t.Fatalf("expected first input to be preserved, got %+v", input)
	}
}

func TestCoalesceNormalInputAggregatesInMouseMode(t *testing.T) {
	application := app{mouseMode: true, options: DefaultOptions()}
	inputs := bufferedInputs(terminal.Input{Key: "k"}, terminal.Input{Key: "l"})
	_, batch := application.coalesceNormalInput(terminal.Input{Key: "j"}, inputs)
	if batch == nil {
		t.Fatal("expected normal scroll batch while virtual mouse is visible")
	}
	if batch.scrollY != 0 || batch.scrollX != application.options.KeyScrollPixels {
		t.Fatalf("unexpected scroll batch: %+v", batch)
	}
}

func TestCoalesceNormalInputSkipsWheel(t *testing.T) {
	application := app{options: DefaultOptions()}
	inputs := bufferedInputs(terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelUp"}})
	input, batch := application.coalesceNormalInput(terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelDown"}}, inputs)
	if batch != nil {
		t.Fatalf("expected no wheel batch, got %+v", batch)
	}
	if input.Mouse == nil || input.Mouse.Button != "wheelDown" {
		t.Fatalf("expected first wheel input to be preserved, got %+v", input)
	}
	select {
	case next := <-inputs:
		if next.Mouse == nil || next.Mouse.Button != "wheelUp" {
			t.Fatalf("expected queued wheel input to remain untouched, got %+v", next)
		}
	default:
		t.Fatal("expected queued wheel input to remain untouched")
	}
}

func TestVirtualMouseLeftClickMovesAndArmsCell(t *testing.T) {
	application := testMouseModeApp()
	mouse := terminal.Mouse{Action: "press", Button: "left", X: 3, Y: 4}
	if err := application.handleVirtualMouseClick(mouse); err != nil {
		t.Fatal(err)
	}
	if !application.virtualMouse.Active || !application.virtualMouse.Dirty || !application.virtualMouse.ClickArmed {
		t.Fatalf("expected active dirty virtual mouse, got %+v", application.virtualMouse)
	}
	if application.virtualMouse.X != 25 || application.virtualMouse.Y != 50 {
		t.Fatalf("unexpected virtual mouse position: %+v", application.virtualMouse)
	}
	if application.lastMessage != "" {
		t.Fatalf("expected virtual mouse move to stay quiet, got %q", application.lastMessage)
	}
	if !application.virtualMouseMatchesCell(mouse, application.layout()) {
		t.Fatalf("expected virtual mouse to match clicked cell, got %+v", application.virtualMouse)
	}
}

func TestVirtualMouseIsMarkedDirtyAfterPageChange(t *testing.T) {
	application := testMouseModeApp()
	application.virtualMouse = virtualMouse{Active: true, Dirty: false, X: 25, Y: 50}
	if err := application.afterPageChange(nil); err != nil {
		t.Fatal(err)
	}
	if !application.virtualMouse.Dirty {
		t.Fatalf("expected virtual mouse to be dirty after page change, got %+v", application.virtualMouse)
	}
}

func TestAddressEditPreservesVirtualMouseOverlay(t *testing.T) {
	application := testMouseModeApp()
	application.virtualMouse = virtualMouse{Active: true, Dirty: false, X: 25, Y: 50}
	application.startAddressEdit("https://example.com")
	if !application.mouseMode {
		t.Fatal("expected virtual mouse overlay to remain enabled")
	}
	if application.virtualMouse.X != 25 || application.virtualMouse.Y != 50 {
		t.Fatalf("expected virtual mouse position to be preserved, got %+v", application.virtualMouse)
	}
	if application.virtualMouse.ClickArmed {
		t.Fatalf("expected address edit to disarm click, got %+v", application.virtualMouse)
	}
}

func TestAddressEditPreservesKeyboardMode(t *testing.T) {
	application := testMouseModeApp()
	application.keyboardMode = true
	application.startAddressEdit("https://example.com")
	if !application.keyboardMode {
		t.Fatal("expected page keyboard toggle to remain enabled")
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
