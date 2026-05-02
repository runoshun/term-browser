package cli

import (
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/runoshun/term-browser/internal/gotermbrowser/browser"
	"github.com/runoshun/term-browser/internal/gotermbrowser/renderers"
	"github.com/runoshun/term-browser/internal/gotermbrowser/terminal"
)

type app struct {
	addressEdit    *terminal.AddressEdit
	interactive    bool
	lastMessage    string
	mouseMode      bool
	navigationMode string
	options        Options
	pendingInputs  []terminal.Input
	renderer       renderers.Renderer
	renderState    renderers.State
	runtime        *browser.Runtime
	session        *terminal.Session
	stderr         io.Writer
	stdout         io.Writer
	virtualMouse   virtualMouse
}

var errQuit = errors.New("quit")

const (
	navigationModeNormal = "normal"
	navigationModeVim    = "vim"
	maxQueuedInputAge    = 500 * time.Millisecond
)

type virtualMouse struct {
	Active     bool
	ClickArmed bool
	Dirty      bool
	X          int
	Y          int
}

func Run(argv []string, stdout, stderr io.Writer) error {
	if len(argv) > 0 && (argv[0] == "open" || argv[0] == "goto") {
		return runOpenCommand(argv[1:], stdout)
	}
	if len(argv) > 0 && argv[0] == "cdp-url" {
		return runCDPURLCommand(argv[1:], stdout)
	}
	if len(argv) > 0 && argv[0] == "cdp-port" {
		return runCDPPortCommand(argv[1:], stdout)
	}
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
	launchCDPPort := 0
	if options.Session != "" && options.CDPEndpoint() == "" {
		port, err := allocateCDPPort()
		if err != nil {
			return fmt.Errorf("failed to allocate CDP port for session: %w", err)
		}
		launchCDPPort = port
	}
	runtime, err := browser.New(browser.Options{
		BrowserLaunchOptions: options.BrowserLaunchOptions,
		BrowserPath:          options.BrowserPath,
		CDPPort:              launchCDPPort,
		CDPURL:               options.CDPEndpoint(),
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
	if options.Session != "" {
		if err := writeSessionRecord(sessionRecord{
			Session:  options.Session,
			PID:      os.Getpid(),
			CDPURL:   runtime.CDPEndpoint(),
			TargetID: runtime.TargetID(),
			PageURL:  runtime.CurrentURL(),
		}); err != nil {
			return err
		}
		defer removeSessionRecord(options.Session)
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
		options:        options,
		navigationMode: navigationModeNormal,
		interactive:    interactive,
		renderer:       renderer,
		runtime:        runtime,
		session:        session,
		stderr:         stderr,
		stdout:         stdout,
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
		if len(a.pendingInputs) > 0 {
			input := a.pendingInputs[0]
			a.pendingInputs = a.pendingInputs[1:]
			if staleInput(input, time.Now()) {
				continue
			}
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
			if staleInput(input, time.Now()) {
				continue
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
	if staleInput(input, time.Now()) {
		return false, nil
	}
	input, vimBatch := a.coalesceVimInput(input, inputs)
	var wheelBatch *wheelInputBatch
	if vimBatch == nil {
		input, wheelBatch = a.coalesceWheelInput(input, inputs)
	}
	wasAddressEditing := a.addressEdit != nil && input.Mouse == nil
	quit := false
	var err error
	switch {
	case vimBatch != nil:
		quit, err = a.handleVimBatch(*vimBatch)
	case wheelBatch != nil:
		err = a.handleWheelBatch(*wheelBatch)
	default:
		quit, err = a.handleInput(input)
	}
	if errors.Is(err, errQuit) {
		return true, nil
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

type vimInputBatch struct {
	redraw  bool
	scrollX int
	scrollY int
}

type wheelInputBatch struct {
	scrollY int
}

func (a *app) coalesceVimInput(first terminal.Input, inputs <-chan terminal.Input) (terminal.Input, *vimInputBatch) {
	if a.addressEdit != nil || !a.isVimMode() {
		return first, nil
	}
	batch, ok := a.vimBatchForInput(first)
	if !ok {
		return first, nil
	}
	for {
		select {
		case next, ok := <-inputs:
			if !ok {
				return terminal.Input{}, &batch
			}
			if staleInput(next, time.Now()) {
				continue
			}
			nextBatch, ok := a.vimBatchForInput(next)
			if !ok {
				return next, nil
			}
			batch.merge(nextBatch)
		default:
			return terminal.Input{}, &batch
		}
	}
}

func (a *app) coalesceWheelInput(first terminal.Input, inputs <-chan terminal.Input) (terminal.Input, *wheelInputBatch) {
	batch, ok := a.wheelBatchForInput(first)
	if !ok {
		return first, nil
	}
	for {
		select {
		case next, ok := <-inputs:
			if !ok {
				return terminal.Input{}, &batch
			}
			if staleInput(next, time.Now()) {
				continue
			}
			nextBatch, ok := a.wheelBatchForInput(next)
			if !ok {
				a.pendingInputs = append(a.pendingInputs, next)
				return terminal.Input{}, &batch
			}
			batch.merge(nextBatch)
		default:
			return terminal.Input{}, &batch
		}
	}
}

func staleInput(input terminal.Input, now time.Time) bool {
	if input.ReceivedAt.IsZero() || isQuitInput(input) {
		return false
	}
	return now.Sub(input.ReceivedAt) > maxQueuedInputAge
}

func isQuitInput(input terminal.Input) bool {
	return input.Mouse == nil && (input.Key == "Ctrl-c" || input.Key == "Ctrl-d")
}

func (a *app) isVimMode() bool {
	return a.navigationMode == navigationModeVim
}

func (a *app) vimBatchForInput(input terminal.Input) (vimInputBatch, bool) {
	if input.Mouse != nil {
		return vimInputBatch{}, false
	}
	switch input.Key {
	case "j":
		return vimInputBatch{scrollY: a.options.KeyScrollPixels}, true
	case "k":
		return vimInputBatch{scrollY: -a.options.KeyScrollPixels}, true
	case "h":
		return vimInputBatch{scrollX: -a.options.KeyScrollPixels}, true
	case "l":
		return vimInputBatch{scrollX: a.options.KeyScrollPixels}, true
	case "Ctrl-f":
		return vimInputBatch{scrollY: a.layout().ViewportHeight / 2}, true
	case "Ctrl-b":
		return vimInputBatch{scrollY: -a.layout().ViewportHeight / 2}, true
	case "r":
		return vimInputBatch{redraw: true}, true
	default:
		return vimInputBatch{}, false
	}
}

func (b *vimInputBatch) merge(next vimInputBatch) {
	b.redraw = b.redraw || next.redraw
	b.scrollX += next.scrollX
	b.scrollY += next.scrollY
}

func (a *app) wheelBatchForInput(input terminal.Input) (wheelInputBatch, bool) {
	if input.Mouse == nil || input.Mouse.Action != "wheel" {
		return wheelInputBatch{}, false
	}
	if input.Mouse.Button == "wheelUp" {
		return wheelInputBatch{scrollY: -a.options.WheelScrollPixels}, true
	}
	return wheelInputBatch{scrollY: a.options.WheelScrollPixels}, true
}

func (b *wheelInputBatch) merge(next wheelInputBatch) {
	b.scrollY += next.scrollY
}

func (a *app) handleVimBatch(batch vimInputBatch) (bool, error) {
	if batch.redraw {
		a.lastMessage = "redraw"
	}
	if batch.scrollX == 0 && batch.scrollY == 0 {
		return false, nil
	}
	return false, a.runtime.ScrollBy(batch.scrollX, batch.scrollY)
}

func (a *app) handleWheelBatch(batch wheelInputBatch) error {
	if batch.scrollY == 0 {
		return nil
	}
	return a.runtime.ScrollBy(0, batch.scrollY)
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
	header := terminal.Header(pageURL, loading, layout.Cols, a.addressEdit, a.headerState())
	footer := terminal.Footer(a.lastMessage, a.addressEdit != nil, a.isVimMode(), a.mouseMode, layout.Cols)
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
	header := terminal.Header("", false, layout.Cols, a.addressEdit, a.headerState())
	_, _ = fmt.Fprintf(a.stdout, "\x1b[1;1H\x1b[2K%s", header)
}

func (a *app) headerState() terminal.HeaderState {
	return terminal.HeaderState{
		MouseMode: a.mouseMode,
	}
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
			return false, a.handleVirtualMouseClick(*input.Mouse)
		}
		return false, a.handleMouse(*input.Mouse)
	}
	switch input.Key {
	case "Ctrl-c", "Ctrl-d":
		return true, nil
	}
	if a.addressEdit != nil {
		return false, a.handleAddressInput(input)
	}
	if !a.isVimMode() {
		return false, a.handleNormalModeInput(input)
	}
	switch input.Key {
	case "q":
		return true, nil
	case "i":
		a.setNavigationMode(navigationModeNormal)
	case "m":
		return false, a.toggleMouseMode()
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
		return false, a.afterPageChange(a.runtime.Back())
	case ">":
		return false, a.afterPageChange(a.runtime.Forward())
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
		return false, a.afterPageChange(a.runtime.Reload())
	case "Enter", " ", "Space", "Escape", "Backspace", "Delete":
		return false, a.runtime.Press(input.Key)
	}
	return false, nil
}

func (a *app) handleNormalModeInput(input terminal.Input) error {
	if input.Key == "Escape" {
		a.setNavigationMode(navigationModeVim)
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

func (a *app) toggleNavigationMode() {
	if a.isVimMode() {
		a.setNavigationMode(navigationModeNormal)
		return
	}
	a.setNavigationMode(navigationModeVim)
}

func (a *app) setNavigationMode(mode string) {
	a.navigationMode = mode
}

func (a *app) toggleMouseMode() error {
	if a.mouseMode {
		return a.stopMouseMode()
	}
	return a.startMouseMode()
}

func (a *app) startMouseMode() error {
	a.mouseMode = true
	layout := a.layout()
	a.ensureVirtualMouse(layout)
	a.virtualMouse.ClickArmed = false
	a.virtualMouse.Dirty = true
	return nil
}

func (a *app) stopMouseMode() error {
	a.mouseMode = false
	a.virtualMouse.ClickArmed = false
	a.virtualMouse.Dirty = false
	a.lastMessage = "mouse off"
	if a.runtime == nil {
		return nil
	}
	return a.runtime.HideVirtualMouse()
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

func (a *app) moveVirtualMouseTo(x, y int) error {
	layout := a.layout()
	a.ensureVirtualMouse(layout)
	a.virtualMouse.X = clampInt(x, 0, layout.ViewportWidth-1)
	a.virtualMouse.Y = clampInt(y, 0, layout.ViewportHeight-1)
	a.virtualMouse.ClickArmed = true
	a.virtualMouse.Dirty = true
	return nil
}

func (a *app) ensureVirtualMouse(layout terminal.Layout) {
	if !a.virtualMouse.Active {
		a.virtualMouse = virtualMouse{
			Active:     true,
			ClickArmed: false,
			Dirty:      true,
			X:          layout.ViewportWidth / 2,
			Y:          layout.ViewportHeight / 2,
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
			return a.afterPageChange(a.runtime.Navigate(address))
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
	if a.addressEdit == nil {
		switch terminal.FooterAction(mouse, layout) {
		case "navigation":
			a.toggleNavigationMode()
			return nil
		}
	}
	switch terminal.HeaderAction(mouse, layout) {
	case "back":
		return a.afterPageChange(a.runtime.Back())
	case "forward":
		return a.afterPageChange(a.runtime.Forward())
	case "mouse":
		return a.toggleMouseMode()
	case "address":
		a.startAddressEdit(a.runtime.CurrentURL())
		return nil
	case "quit":
		return errQuit
	}
	x, y, ok := terminal.BrowserPoint(mouse, layout)
	if !ok {
		return nil
	}
	return a.afterPageChange(a.runtime.Click(x, y))
}

func (a *app) handleVirtualMouseClick(mouse terminal.Mouse) error {
	if mouse.Action == "wheel" {
		return a.handleMouse(mouse)
	}
	if mouse.Action != "press" || mouse.Button != "left" {
		return nil
	}
	layout := a.layout()
	if terminal.HeaderAction(mouse, layout) != "" || terminal.FooterAction(mouse, layout) != "" {
		return a.handleMouse(mouse)
	}
	x, y, ok := terminal.BrowserPoint(mouse, layout)
	if !ok {
		return nil
	}
	if a.virtualMouse.ClickArmed && a.virtualMouseMatchesCell(mouse, layout) {
		return a.afterPageChange(a.runtime.Click(a.virtualMouse.X, a.virtualMouse.Y))
	}
	return a.moveVirtualMouseTo(x, y)
}

func (a *app) afterPageChange(err error) error {
	if err == nil && a.mouseMode {
		a.virtualMouse.Dirty = true
	}
	return err
}

func (a *app) virtualMouseMatchesCell(mouse terminal.Mouse, layout terminal.Layout) bool {
	col, row, ok := browserCell(mouse, layout)
	if !ok {
		return false
	}
	virtualCol, virtualRow, ok := a.virtualMouseCell(layout)
	return ok && col == virtualCol && row == virtualRow
}

func (a *app) virtualMouseCell(layout terminal.Layout) (int, int, bool) {
	if layout.Cols <= 0 || layout.ImageRows <= 0 || layout.ViewportWidth <= 0 || layout.ViewportHeight <= 0 {
		return 0, 0, false
	}
	a.ensureVirtualMouse(layout)
	col := clampInt(int(float64(a.virtualMouse.X)/float64(layout.ViewportWidth)*float64(layout.Cols)), 0, layout.Cols-1)
	row := clampInt(int(float64(a.virtualMouse.Y)/float64(layout.ViewportHeight)*float64(layout.ImageRows)), 0, layout.ImageRows-1)
	return col, row, true
}

func browserCell(mouse terminal.Mouse, layout terminal.Layout) (int, int, bool) {
	col := mouse.X - 1
	row := mouse.Y - 1 - layout.ImageTop
	if col < 0 || row < 0 || col >= layout.Cols || row >= layout.ImageRows {
		return 0, 0, false
	}
	return col, row, true
}

func (a *app) startAddressEdit(text string) {
	a.virtualMouse.ClickArmed = false
	a.addressEdit = &terminal.AddressEdit{Cursor: len(text), Text: text}
}

func (a *app) layout() terminal.Layout {
	return a.session.Size(a.options.Cols, a.options.Rows, a.options.ReservedRows, terminal.CellOption{
		Mode:   a.options.Cell.Mode,
		Width:  a.options.Cell.Width,
		Height: a.options.Cell.Height,
	})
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
