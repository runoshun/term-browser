package cli

import (
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"term-browser/internal/gotermbrowser/browser"
	"term-browser/internal/gotermbrowser/renderers"
	"term-browser/internal/gotermbrowser/terminal"
)

type app struct {
	addressEdit  *terminal.AddressEdit
	inputMode    bool
	interactive  bool
	lastMessage  string
	mouseMode    bool
	options      Options
	pendingInput *terminal.Input
	renderer     renderers.Renderer
	renderState  renderers.State
	runtime      *browser.Runtime
	session      *terminal.Session
	stderr       io.Writer
	stdout       io.Writer
	virtualMouse virtualMouse
}

type virtualMouse struct {
	Active bool
	Dirty  bool
	X      int
	Y      int
}

func Run(argv []string, stdout, stderr io.Writer) error {
	options, err := ParseArgs(argv)
	if err != nil {
		return err
	}
	if options.Help {
		_, _ = fmt.Fprint(stdout, Usage())
		return nil
	}
	renderer, err := renderers.New(options.Renderer)
	if err != nil {
		return err
	}
	runtime, err := browser.New(browser.Options{
		BrowserLaunchOptions: options.BrowserLaunchOptions,
		BrowserPath:          options.BrowserPath,
		DeviceScaleFactor:    options.DeviceScaleFactor,
		Headless:             options.Headless,
		Locale:               options.Locale,
		NavigationTimeout:    options.NavigationTimeout,
		ProfileDir:           options.ProfileDir,
		Timezone:             options.Timezone,
	})
	if err != nil {
		return err
	}
	defer runtime.Close()
	if err := runtime.Navigate(options.Target); err != nil {
		return err
	}
	session := terminal.NewSession(os.Stdin, stdout, options.Console)
	interactive := shouldUseInteractive(options, session.IsTerminal())
	altScreen := options.AltScreen == "true" || (options.AltScreen == "auto" && interactive && options.Display)
	if interactive {
		if err := session.Start(altScreen); err != nil {
			return err
		}
		defer session.Close()
		_, _ = session.DetectCellSize(terminal.CellOption{
			Mode:   options.Cell.Mode,
			Width:  options.Cell.Width,
			Height: options.Cell.Height,
		}, 120*time.Millisecond)
	}
	application := &app{
		options:     options,
		interactive: interactive,
		renderer:    renderer,
		runtime:     runtime,
		session:     session,
		stderr:      stderr,
		stdout:      stdout,
	}
	defer func() {
		_, _ = fmt.Fprint(stdout, renderer.Cleanup(&application.renderState))
	}()
	return application.loop()
}

func shouldUseInteractive(options Options, isTerminal bool) bool {
	return options.Console && options.Display && options.Frames == 0 && isTerminal
}

func (a *app) loop() error {
	inputs := make(chan terminal.Input, 32)
	if a.interactive {
		go a.session.ReadInputs(inputs)
	}
	ticker := time.NewTicker(a.options.Interval)
	defer ticker.Stop()
	frame := 0
	if err := a.renderFrame(frame); err != nil {
		return err
	}
	frame++
	if a.options.Frames == 1 {
		return nil
	}
	for {
		if a.options.Frames > 0 && frame >= a.options.Frames {
			return nil
		}
		if a.pendingInput != nil {
			input := *a.pendingInput
			a.pendingInput = nil
			quit, err := a.processInput(input, inputs, &frame)
			if err != nil {
				return err
			}
			if quit {
				return nil
			}
			continue
		}
		select {
		case input, ok := <-inputs:
			if !ok {
				return nil
			}
			quit, err := a.processInput(input, inputs, &frame)
			if err != nil {
				return err
			}
			if quit {
				return nil
			}
		case <-ticker.C:
			if a.interactive && a.addressEdit != nil {
				a.renderHeaderOnly()
				continue
			}
			if err := a.renderFrame(frame); err != nil {
				return err
			}
			frame++
		}
	}
}

func (a *app) processInput(input terminal.Input, inputs <-chan terminal.Input, frame *int) (bool, error) {
	input, normalBatch := a.coalesceNormalInput(input, inputs)
	var mouseBatch *mouseInputBatch
	if normalBatch == nil {
		input, mouseBatch = a.coalesceMouseModeInput(input, inputs)
	}
	wasAddressEditing := a.addressEdit != nil && input.Mouse == nil
	quit := false
	var err error
	switch {
	case normalBatch != nil:
		quit, err = a.handleNormalBatch(*normalBatch)
	case mouseBatch != nil:
		quit, err = a.handleMouseModeBatch(*mouseBatch)
	default:
		quit, err = a.handleInput(input)
	}
	if err != nil {
		a.lastMessage = "error: " + err.Error()
	}
	if quit {
		return true, nil
	}
	if err == nil && wasAddressEditing && a.addressEdit != nil {
		a.renderHeaderOnly()
		return false, nil
	}
	if err := a.renderFrame(*frame); err != nil {
		return false, err
	}
	*frame++
	return false, nil
}

type normalInputBatch struct {
	redraw  bool
	scrollX int
	scrollY int
}

type mouseInputBatch struct {
	deltaX int
	deltaY int
	redraw bool
}

func (a *app) coalesceNormalInput(first terminal.Input, inputs <-chan terminal.Input) (terminal.Input, *normalInputBatch) {
	if !a.isNormalMode() {
		return first, nil
	}
	batch, ok := a.normalBatchForInput(first)
	if !ok {
		return first, nil
	}
	for {
		select {
		case next, ok := <-inputs:
			if !ok {
				return terminal.Input{}, &batch
			}
			nextBatch, ok := a.normalBatchForInput(next)
			if !ok {
				return next, nil
			}
			batch.merge(nextBatch)
		default:
			return terminal.Input{}, &batch
		}
	}
}

func (a *app) isNormalMode() bool {
	return a.addressEdit == nil && !a.inputMode && !a.mouseMode
}

func (a *app) coalesceMouseModeInput(first terminal.Input, inputs <-chan terminal.Input) (terminal.Input, *mouseInputBatch) {
	if !a.isMouseNavigationMode() {
		return first, nil
	}
	batch, ok := a.mouseBatchForInput(first)
	if !ok {
		return first, nil
	}
	for {
		select {
		case next, ok := <-inputs:
			if !ok {
				return terminal.Input{}, &batch
			}
			nextBatch, ok := a.mouseBatchForInput(next)
			if !ok {
				a.pendingInput = &next
				return terminal.Input{}, &batch
			}
			batch.merge(nextBatch)
		default:
			return terminal.Input{}, &batch
		}
	}
}

func (a *app) isMouseNavigationMode() bool {
	return a.addressEdit == nil && !a.inputMode && a.mouseMode
}

func (a *app) normalBatchForInput(input terminal.Input) (normalInputBatch, bool) {
	if input.Mouse != nil {
		if input.Mouse.Action != "wheel" {
			return normalInputBatch{}, false
		}
		if input.Mouse.Button == "wheelUp" {
			return normalInputBatch{scrollY: -a.options.WheelScrollPixels}, true
		}
		return normalInputBatch{scrollY: a.options.WheelScrollPixels}, true
	}
	switch input.Key {
	case "j":
		return normalInputBatch{scrollY: a.options.KeyScrollPixels}, true
	case "k":
		return normalInputBatch{scrollY: -a.options.KeyScrollPixels}, true
	case "h":
		return normalInputBatch{scrollX: -a.options.KeyScrollPixels}, true
	case "l":
		return normalInputBatch{scrollX: a.options.KeyScrollPixels}, true
	case "Ctrl-f":
		return normalInputBatch{scrollY: a.layout().ViewportHeight / 2}, true
	case "Ctrl-b":
		return normalInputBatch{scrollY: -a.layout().ViewportHeight / 2}, true
	case "r":
		return normalInputBatch{redraw: true}, true
	default:
		return normalInputBatch{}, false
	}
}

func (a *app) mouseBatchForInput(input terminal.Input) (mouseInputBatch, bool) {
	if input.Mouse != nil {
		return mouseInputBatch{}, false
	}
	switch input.Key {
	case "h", "ArrowLeft":
		return mouseInputBatch{deltaX: -a.mouseStepX()}, true
	case "l", "ArrowRight":
		return mouseInputBatch{deltaX: a.mouseStepX()}, true
	case "k", "ArrowUp":
		return mouseInputBatch{deltaY: -a.mouseStepY()}, true
	case "j", "ArrowDown":
		return mouseInputBatch{deltaY: a.mouseStepY()}, true
	case "r":
		return mouseInputBatch{redraw: true}, true
	default:
		return mouseInputBatch{}, false
	}
}

func (b *normalInputBatch) merge(next normalInputBatch) {
	b.redraw = b.redraw || next.redraw
	b.scrollX += next.scrollX
	b.scrollY += next.scrollY
}

func (b *mouseInputBatch) merge(next mouseInputBatch) {
	b.deltaX += next.deltaX
	b.deltaY += next.deltaY
	b.redraw = b.redraw || next.redraw
}

func (a *app) handleNormalBatch(batch normalInputBatch) (bool, error) {
	if batch.redraw {
		a.lastMessage = "redraw"
	}
	if batch.scrollX == 0 && batch.scrollY == 0 {
		return false, nil
	}
	return false, a.runtime.ScrollBy(batch.scrollX, batch.scrollY)
}

func (a *app) handleMouseModeBatch(batch mouseInputBatch) (bool, error) {
	if batch.redraw {
		a.lastMessage = "redraw"
	}
	if batch.deltaX == 0 && batch.deltaY == 0 {
		return false, nil
	}
	return false, a.moveVirtualMouse(batch.deltaX, batch.deltaY)
}

func (a *app) renderFrame(frame int) error {
	layout := a.layout()
	if err := a.runtime.Resize(layout.ViewportWidth, layout.ViewportHeight); err != nil {
		return err
	}
	if a.mouseMode {
		if err := a.syncVirtualMouse(layout); err != nil {
			return err
		}
	}
	pageURL := a.runtime.CurrentURL()
	loading := a.runtime.IsLoading()
	screenshot, err := a.runtime.Screenshot()
	if err != nil {
		return err
	}
	var output string
	if a.options.Display {
		output, err = a.renderer.Render(screenshot, renderers.Options{
			Cols:           layout.Cols,
			Rows:           layout.ImageRows,
			ViewportHeight: layout.ViewportHeight,
			ViewportWidth:  layout.ViewportWidth,
		}, &a.renderState)
		if err != nil {
			return err
		}
	}
	if !a.options.Display {
		_, _ = fmt.Fprintf(a.stdout, "frame=%d url=%s renderer=%s viewport=%dx%d terminal=%dx%d imageRows=%d cell=%.2fx%.2f screenshotBytes=%d\n",
			frame, pageURL, a.renderer.Name(), layout.ViewportWidth, layout.ViewportHeight, layout.Cols, layout.Rows, layout.ImageRows, layout.CellWidth, layout.CellHeight, len(screenshot))
		return nil
	}
	a.renderDisplay(output, pageURL, loading, layout)
	a.lastMessage = ""
	return nil
}

func (a *app) renderDisplay(output, pageURL string, loading bool, layout terminal.Layout) {
	header := terminal.Header(pageURL, loading, layout.Cols, a.addressEdit)
	footer := terminal.Footer(a.lastMessage, a.addressEdit != nil, a.inputMode, a.mouseMode, layout.Cols)
	if !a.interactive {
		if layout.HeaderRows > 0 {
			a.writeDisplayLine(header)
		}
		a.writeDisplay(output)
		if layout.FooterRows > 0 {
			a.writeDisplayFinalLine(footer)
		}
		return
	}
	if a.options.ClearEachFrame || a.session.Alt {
		_, _ = fmt.Fprint(a.stdout, "\x1b[H")
	}
	if layout.HeaderRows > 0 {
		_, _ = fmt.Fprintf(a.stdout, "\x1b[1;1H\x1b[2K%s", header)
	}
	_, _ = fmt.Fprintf(a.stdout, "\x1b[%d;1H", layout.ImageTop+1)
	a.writeDisplay(stripTrailingLineFeeds(output))
	_, _ = fmt.Fprint(a.stdout, "\x1b[J")
	if layout.FooterRows > 0 && layout.Rows > 0 {
		_, _ = fmt.Fprintf(a.stdout, "\x1b[%d;1H\x1b[2K%s", layout.Rows, footer)
	}
}

func (a *app) renderHeaderOnly() {
	if !a.interactive || !a.options.Display {
		return
	}
	layout := a.layout()
	if layout.HeaderRows < 1 {
		return
	}
	header := terminal.Header("", false, layout.Cols, a.addressEdit)
	_, _ = fmt.Fprintf(a.stdout, "\x1b[1;1H\x1b[2K%s", header)
}

func stripTrailingLineFeeds(value string) string {
	return strings.TrimRight(value, "\n")
}

func (a *app) writeDisplay(value string) {
	if a.interactive {
		value = strings.ReplaceAll(value, "\n", "\r\n")
	}
	_, _ = fmt.Fprint(a.stdout, value)
}

func (a *app) writeDisplayLine(value string) {
	if a.interactive {
		_, _ = fmt.Fprint(a.stdout, value, "\r\n")
		return
	}
	_, _ = fmt.Fprintln(a.stdout, value)
}

func (a *app) writeDisplayFinalLine(value string) {
	if a.interactive {
		_, _ = fmt.Fprint(a.stdout, value)
		return
	}
	_, _ = fmt.Fprintln(a.stdout, value)
}

func (a *app) handleInput(input terminal.Input) (bool, error) {
	if input.Mouse != nil {
		if a.mouseMode {
			return false, a.handleMouseModeMouse(*input.Mouse)
		}
		return false, a.handleMouse(*input.Mouse)
	}
	if a.addressEdit != nil {
		return false, a.handleAddressInput(input)
	}
	if a.inputMode {
		return false, a.handlePageInput(input)
	}
	if a.mouseMode {
		return a.handleMouseModeInput(input)
	}
	switch input.Key {
	case "q", "Ctrl-c", "Ctrl-d":
		return true, nil
	case "i":
		a.inputMode = true
		a.lastMessage = "input mode"
	case "m":
		return false, a.startMouseMode()
	case "o":
		a.startAddressEdit(a.runtime.CurrentURL())
	case "j":
		return false, a.runtime.ScrollBy(0, a.options.KeyScrollPixels)
	case "k":
		return false, a.runtime.ScrollBy(0, -a.options.KeyScrollPixels)
	case "h":
		return false, a.runtime.ScrollBy(-a.options.KeyScrollPixels, 0)
	case "l":
		return false, a.runtime.ScrollBy(a.options.KeyScrollPixels, 0)
	case "g":
		return false, a.runtime.ScrollTo("top")
	case "G":
		return false, a.runtime.ScrollTo("bottom")
	case "Ctrl-f":
		return false, a.runtime.ScrollBy(0, a.layout().ViewportHeight/2)
	case "Ctrl-b":
		return false, a.runtime.ScrollBy(0, -a.layout().ViewportHeight/2)
	case "<":
		return false, a.runtime.Back()
	case ">":
		return false, a.runtime.Forward()
	case "+":
		zoom, err := a.runtime.ZoomBy(0.1)
		a.lastMessage = fmt.Sprintf("zoom %.0f%%", zoom*100)
		return false, err
	case "-":
		zoom, err := a.runtime.ZoomBy(-0.1)
		a.lastMessage = fmt.Sprintf("zoom %.0f%%", zoom*100)
		return false, err
	case "0":
		zoom, err := a.runtime.ResetZoom()
		a.lastMessage = fmt.Sprintf("zoom %.0f%%", zoom*100)
		return false, err
	case "r":
		a.lastMessage = "redraw"
	case "R":
		return false, a.runtime.Reload()
	case "Enter", " ", "Space", "Escape", "Backspace", "Delete":
		return false, a.runtime.Press(input.Key)
	}
	return false, nil
}

func (a *app) handlePageInput(input terminal.Input) error {
	if input.Key == "Escape" {
		a.inputMode = false
		return a.runtime.Press("Escape")
	}
	if input.IsText && input.Text != "" {
		return a.runtime.TypeText(input.Text)
	}
	if input.Key != "" {
		return a.runtime.Press(input.Key)
	}
	return nil
}

func (a *app) handleMouseModeInput(input terminal.Input) (bool, error) {
	switch input.Key {
	case "q", "Ctrl-c", "Ctrl-d":
		return true, nil
	case "Escape":
		a.mouseMode = false
		a.lastMessage = "normal mode"
		return false, a.runtime.HideVirtualMouse()
	case "Enter", " ", "Space":
		err := a.runtime.Click(a.virtualMouse.X, a.virtualMouse.Y)
		a.virtualMouse.Dirty = true
		return false, err
	case "h", "ArrowLeft":
		return false, a.moveVirtualMouse(-a.mouseStepX(), 0)
	case "l", "ArrowRight":
		return false, a.moveVirtualMouse(a.mouseStepX(), 0)
	case "k", "ArrowUp":
		return false, a.moveVirtualMouse(0, -a.mouseStepY())
	case "j", "ArrowDown":
		return false, a.moveVirtualMouse(0, a.mouseStepY())
	case "r":
		a.lastMessage = "redraw"
	}
	return false, nil
}

func (a *app) startMouseMode() error {
	a.mouseMode = true
	a.inputMode = false
	layout := a.layout()
	a.ensureVirtualMouse(layout)
	a.lastMessage = virtualMouseMessage(a.virtualMouse)
	return nil
}

func (a *app) syncVirtualMouse(layout terminal.Layout) error {
	a.ensureVirtualMouse(layout)
	if !a.virtualMouse.Dirty {
		return nil
	}
	if err := a.runtime.MoveMouse(a.virtualMouse.X, a.virtualMouse.Y); err != nil {
		return err
	}
	a.virtualMouse.Dirty = false
	return nil
}

func (a *app) moveVirtualMouse(deltaX, deltaY int) error {
	layout := a.layout()
	a.ensureVirtualMouse(layout)
	a.virtualMouse.X = clampInt(a.virtualMouse.X+deltaX, 0, layout.ViewportWidth-1)
	a.virtualMouse.Y = clampInt(a.virtualMouse.Y+deltaY, 0, layout.ViewportHeight-1)
	a.virtualMouse.Dirty = true
	a.lastMessage = virtualMouseMessage(a.virtualMouse)
	return nil
}

func (a *app) moveVirtualMouseTo(x, y int) error {
	layout := a.layout()
	a.ensureVirtualMouse(layout)
	a.virtualMouse.X = clampInt(x, 0, layout.ViewportWidth-1)
	a.virtualMouse.Y = clampInt(y, 0, layout.ViewportHeight-1)
	a.virtualMouse.Dirty = true
	a.lastMessage = virtualMouseMessage(a.virtualMouse)
	return nil
}

func (a *app) ensureVirtualMouse(layout terminal.Layout) {
	if !a.virtualMouse.Active {
		a.virtualMouse = virtualMouse{
			Active: true,
			Dirty:  true,
			X:      layout.ViewportWidth / 2,
			Y:      layout.ViewportHeight / 2,
		}
	}
	x := clampInt(a.virtualMouse.X, 0, layout.ViewportWidth-1)
	y := clampInt(a.virtualMouse.Y, 0, layout.ViewportHeight-1)
	if x != a.virtualMouse.X || y != a.virtualMouse.Y {
		a.virtualMouse.Dirty = true
	}
	a.virtualMouse.X = x
	a.virtualMouse.Y = y
}

func (a *app) mouseStepX() int {
	return positiveInt(int(a.layout().CellWidth+0.5), 1)
}

func (a *app) mouseStepY() int {
	return positiveInt(int(a.layout().CellHeight+0.5), 1)
}

func (a *app) handleAddressInput(input terminal.Input) error {
	edit := a.addressEdit
	switch input.Key {
	case "Escape":
		a.addressEdit = nil
	case "Enter":
		address := strings.TrimSpace(edit.Text)
		a.addressEdit = nil
		if address != "" {
			a.lastMessage = "opening " + address
			return a.runtime.Navigate(address)
		}
	case "Backspace":
		if edit.Cursor > 0 {
			edit.Text = edit.Text[:edit.Cursor-1] + edit.Text[edit.Cursor:]
			edit.Cursor--
		}
	case "Delete":
		if edit.Cursor < len(edit.Text) {
			edit.Text = edit.Text[:edit.Cursor] + edit.Text[edit.Cursor+1:]
		}
	case "ArrowLeft":
		if edit.Cursor > 0 {
			edit.Cursor--
		}
	case "ArrowRight":
		if edit.Cursor < len(edit.Text) {
			edit.Cursor++
		}
	case "Ctrl-b":
		edit.Cursor = 0
	case "Ctrl-f":
		edit.Cursor = len(edit.Text)
	case "Ctrl-u":
		edit.Text = ""
		edit.Cursor = 0
	default:
		if input.IsText && input.Text != "" {
			edit.Text = edit.Text[:edit.Cursor] + input.Text + edit.Text[edit.Cursor:]
			edit.Cursor += len(input.Text)
		}
	}
	return nil
}

func (a *app) handleMouse(mouse terminal.Mouse) error {
	layout := a.layout()
	if mouse.Action == "wheel" {
		if mouse.Button == "wheelUp" {
			return a.runtime.ScrollBy(0, -a.options.WheelScrollPixels)
		}
		return a.runtime.ScrollBy(0, a.options.WheelScrollPixels)
	}
	if mouse.Action != "press" || mouse.Button != "left" {
		return nil
	}
	switch terminal.HeaderAction(mouse, layout) {
	case "back":
		return a.runtime.Back()
	case "forward":
		return a.runtime.Forward()
	case "address":
		a.startAddressEdit(a.runtime.CurrentURL())
		return nil
	}
	x, y, ok := terminal.BrowserPoint(mouse, layout)
	if !ok {
		return nil
	}
	return a.runtime.Click(x, y)
}

func (a *app) handleMouseModeMouse(mouse terminal.Mouse) error {
	if mouse.Action == "wheel" {
		return a.handleMouse(mouse)
	}
	if mouse.Action != "press" || mouse.Button != "left" {
		return nil
	}
	x, y, ok := terminal.BrowserPoint(mouse, a.layout())
	if !ok {
		return nil
	}
	return a.moveVirtualMouseTo(x, y)
}

func (a *app) startAddressEdit(text string) {
	if a.mouseMode && a.runtime != nil {
		_ = a.runtime.HideVirtualMouse()
	}
	a.mouseMode = false
	a.addressEdit = &terminal.AddressEdit{Cursor: len(text), Text: text}
	a.inputMode = false
}

func (a *app) layout() terminal.Layout {
	return a.session.Size(a.options.Cols, a.options.Rows, a.options.ReservedRows, terminal.CellOption{
		Mode:   a.options.Cell.Mode,
		Width:  a.options.Cell.Width,
		Height: a.options.Cell.Height,
	})
}

func virtualMouseMessage(mouse virtualMouse) string {
	return fmt.Sprintf("mouse %d,%d", mouse.X, mouse.Y)
}

func clampInt(value, min, max int) int {
	if max < min {
		return min
	}
	if value < min {
		return min
	}
	if value > max {
		return max
	}
	return value
}

func positiveInt(value, fallback int) int {
	if value > 0 {
		return value
	}
	return fallback
}
