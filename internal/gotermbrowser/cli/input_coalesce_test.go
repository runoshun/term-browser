package cli

import (
	"errors"
	"testing"
	"time"

	"github.com/runoshun/term-browser/internal/gotermbrowser/terminal"
)

func TestCoalesceVimInputAggregatesScroll(t *testing.T) {
	application := app{navigationMode: navigationModeVim, options: DefaultOptions()}
	inputs := bufferedInputs(
		terminal.Input{Key: "j"},
		terminal.Input{Key: "k"},
		terminal.Input{Key: "l"},
	)
	_, batch := application.coalesceVimInput(terminal.Input{Key: "j"}, inputs)
	if batch == nil {
		t.Fatal("expected vim scroll batch")
	}
	if batch.scrollY != application.options.KeyScrollPixels || batch.scrollX != application.options.KeyScrollPixels {
		t.Fatalf("unexpected scroll batch: %+v", batch)
	}
}

func TestCoalesceVimInputPrioritizesStateChangingKey(t *testing.T) {
	application := app{navigationMode: navigationModeVim, options: DefaultOptions()}
	inputs := bufferedInputs(
		terminal.Input{Key: "o"},
		terminal.Input{Key: "a", Text: "a", IsText: true},
	)
	input, batch := application.coalesceVimInput(terminal.Input{Key: "j"}, inputs)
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

func TestCoalesceVimInputSkipsNonVimModes(t *testing.T) {
	application := app{addressEdit: &terminal.AddressEdit{}, options: DefaultOptions()}
	inputs := bufferedInputs(terminal.Input{Key: "k"})
	input, batch := application.coalesceVimInput(terminal.Input{Key: "j"}, inputs)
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
	application = app{navigationMode: navigationModeNormal, options: DefaultOptions()}
	inputs = bufferedInputs(terminal.Input{Key: "k"})
	input, batch = application.coalesceVimInput(terminal.Input{Key: "j"}, inputs)
	if batch != nil {
		t.Fatalf("expected no batch in normal mode, got %+v", batch)
	}
	if input.Key != "j" {
		t.Fatalf("expected first input to be preserved, got %+v", input)
	}
}

func TestCoalesceVimInputAggregatesInMouseMode(t *testing.T) {
	application := app{mouseMode: true, navigationMode: navigationModeVim, options: DefaultOptions()}
	inputs := bufferedInputs(terminal.Input{Key: "k"}, terminal.Input{Key: "l"})
	_, batch := application.coalesceVimInput(terminal.Input{Key: "j"}, inputs)
	if batch == nil {
		t.Fatal("expected vim scroll batch while virtual mouse is visible")
	}
	if batch.scrollY != 0 || batch.scrollX != application.options.KeyScrollPixels {
		t.Fatalf("unexpected scroll batch: %+v", batch)
	}
}

func TestCoalesceVimInputSkipsWheel(t *testing.T) {
	application := app{navigationMode: navigationModeVim, options: DefaultOptions()}
	inputs := bufferedInputs(terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelUp"}})
	input, batch := application.coalesceVimInput(terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelDown"}}, inputs)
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

func TestCoalesceWheelInputAggregatesQueuedWheelEvents(t *testing.T) {
	application := app{navigationMode: navigationModeNormal, options: DefaultOptions()}
	inputs := bufferedInputs(
		terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelDown"}},
		terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelUp"}},
		terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelDown"}},
	)
	input, batch := application.coalesceWheelInput(terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelDown"}}, inputs)
	if input.Mouse != nil || input.Key != "" {
		t.Fatalf("expected coalesced input to be empty, got %+v", input)
	}
	if batch == nil {
		t.Fatal("expected wheel batch")
	}
	want := application.options.WheelScrollPixels * 2
	if batch.scrollY != want {
		t.Fatalf("unexpected wheel scroll: got %d, want %d", batch.scrollY, want)
	}
	if len(application.pendingInputs) != 0 {
		t.Fatalf("expected no pending inputs, got %+v", application.pendingInputs)
	}
}

func TestCoalesceWheelInputPreservesNextNonWheelInput(t *testing.T) {
	application := app{navigationMode: navigationModeNormal, options: DefaultOptions()}
	inputs := bufferedInputs(
		terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelDown"}},
		terminal.Input{Key: "q"},
	)
	_, batch := application.coalesceWheelInput(terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelDown"}}, inputs)
	if batch == nil {
		t.Fatal("expected wheel batch")
	}
	want := application.options.WheelScrollPixels * 2
	if batch.scrollY != want {
		t.Fatalf("unexpected wheel scroll: got %d, want %d", batch.scrollY, want)
	}
	if len(application.pendingInputs) != 1 || application.pendingInputs[0].Key != "q" {
		t.Fatalf("expected q to remain pending, got %+v", application.pendingInputs)
	}
}

func TestCoalesceWheelInputDropsStaleQueuedWheelEvents(t *testing.T) {
	application := app{navigationMode: navigationModeNormal, options: DefaultOptions()}
	old := time.Now().Add(-maxQueuedInputAge - time.Second)
	inputs := bufferedInputs(
		terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelDown"}, ReceivedAt: old},
		terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelDown"}},
	)
	_, batch := application.coalesceWheelInput(terminal.Input{Mouse: &terminal.Mouse{Action: "wheel", Button: "wheelDown"}}, inputs)
	if batch == nil {
		t.Fatal("expected wheel batch")
	}
	want := application.options.WheelScrollPixels * 2
	if batch.scrollY != want {
		t.Fatalf("unexpected wheel scroll after stale drop: got %d, want %d", batch.scrollY, want)
	}
}

func TestStaleInputKeepsQuitKeys(t *testing.T) {
	old := time.Now().Add(-maxQueuedInputAge - time.Second)
	if !staleInput(terminal.Input{Key: "j", ReceivedAt: old}, time.Now()) {
		t.Fatal("expected old non-quit input to be stale")
	}
	if staleInput(terminal.Input{Key: "Ctrl-c", ReceivedAt: old}, time.Now()) {
		t.Fatal("expected old Ctrl-c to be kept")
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

func TestAddressEditPreservesNavigationMode(t *testing.T) {
	application := testMouseModeApp()
	application.navigationMode = navigationModeNormal
	application.startAddressEdit("https://example.com")
	if application.navigationMode != navigationModeNormal {
		t.Fatal("expected navigation mode to be preserved")
	}
}

func TestControlCQuitsInEveryKeyboardMode(t *testing.T) {
	cases := []struct {
		name string
		app  app
	}{
		{
			name: "vim",
			app:  app{navigationMode: navigationModeVim, options: DefaultOptions()},
		},
		{
			name: "normal",
			app:  app{navigationMode: navigationModeNormal, options: DefaultOptions()},
		},
		{
			name: "address edit",
			app: app{
				addressEdit:    &terminal.AddressEdit{Text: "https://example.com", Cursor: 19},
				navigationMode: navigationModeVim,
				options:        DefaultOptions(),
			},
		},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			quit, err := tt.app.handleInput(terminal.Input{Key: "Ctrl-c"})
			if err != nil {
				t.Fatal(err)
			}
			if !quit {
				t.Fatal("expected Ctrl-c to quit")
			}
		})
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

func TestFooterModeAndHeaderMouseButtonsToggleModes(t *testing.T) {
	application := testHeaderButtonApp()

	if err := application.handleMouse(terminal.Mouse{Action: "press", Button: "left", X: 2, Y: 10}); err != nil {
		t.Fatal(err)
	}
	if !application.isVimMode() {
		t.Fatal("expected footer mode label to switch to vim mode")
	}

	if err := application.handleMouse(terminal.Mouse{Action: "press", Button: "left", X: 2, Y: 10}); err != nil {
		t.Fatal(err)
	}
	if application.isVimMode() {
		t.Fatal("expected footer mode label to switch back to normal mode")
	}

	if err := application.handleMouse(terminal.Mouse{Action: "press", Button: "left", X: 9, Y: 1}); err != nil {
		t.Fatal(err)
	}
	if !application.mouseMode {
		t.Fatal("expected header mouse button to enable virtual mouse")
	}

	if err := application.handleMouse(terminal.Mouse{Action: "press", Button: "left", X: 9, Y: 1}); err != nil {
		t.Fatal(err)
	}
	if application.mouseMode {
		t.Fatal("expected header mouse button to disable virtual mouse")
	}

	if err := application.handleMouse(terminal.Mouse{Action: "press", Button: "left", X: 39, Y: 1}); !errors.Is(err, errQuit) {
		t.Fatalf("expected header close button to quit, got %v", err)
	}
}

func testHeaderButtonApp() app {
	options := DefaultOptions()
	options.Cols = 40
	options.Rows = 10
	return app{
		options: options,
		session: terminal.NewSession(nil, nil, false),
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
