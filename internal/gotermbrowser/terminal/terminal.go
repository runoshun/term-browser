package terminal

import (
	"bufio"
	"fmt"
	"io"
	"math"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/sys/unix"
	"golang.org/x/term"
)

type CellOption struct {
	Mode   string
	Width  int
	Height int
}

type Layout struct {
	CellHeight     float64
	CellWidth      float64
	Cols           int
	FooterRows     int
	HeaderRows     int
	ImageRows      int
	ImageTop       int
	Rows           int
	ViewportHeight int
	ViewportWidth  int
}

type MeasuredCell struct {
	Height         float64
	PhysicalHeight float64
	PhysicalWidth  float64
	PixelRatio     float64
	Width          float64
}

type AddressEdit struct {
	Cursor int
	Text   string
}

type HeaderState struct {
	MouseMode bool
}

type Input struct {
	Key        string
	Mouse      *Mouse
	Text       string
	IsText     bool
	IsResize   bool
	ReceivedAt time.Time
}

type Mouse struct {
	Action string
	Button string
	X      int
	Y      int
}

type Session struct {
	in       *os.File
	measured *MeasuredCell
	mouse    bool
	out      io.Writer
	outFile  *os.File
	old      *term.State
	raw      bool
	Alt      bool
	Console  bool
}

func NewSession(in *os.File, out io.Writer, console bool) *Session {
	session := &Session{in: in, out: out, Console: console}
	if file, ok := out.(*os.File); ok {
		session.outFile = file
	}
	return session
}

func (s *Session) IsTerminal() bool {
	return s.in != nil && term.IsTerminal(int(s.in.Fd()))
}

func (s *Session) Start(alt bool) error {
	if !s.Console || !s.IsTerminal() {
		return nil
	}
	old, err := term.MakeRaw(int(s.in.Fd()))
	if err != nil {
		return fmt.Errorf("failed to enter TTY raw mode: %w", err)
	}
	s.old = old
	s.raw = true
	s.Alt = alt
	if alt {
		_, _ = fmt.Fprint(s.out, "\x1b[?1049h")
	}
	_, _ = fmt.Fprint(s.out, "\x1b[?25l")
	s.enableMouseTracking()
	return nil
}

func (s *Session) Close() {
	if s.Console && s.IsTerminal() {
		s.disableMouseTracking()
		_, _ = fmt.Fprint(s.out, "\x1b[?25h\x1b[0m")
		if s.Alt {
			_, _ = fmt.Fprint(s.out, "\x1b[?1049l")
		}
	}
	if s.raw && s.old != nil {
		_ = term.Restore(int(s.in.Fd()), s.old)
	}
}

func (s *Session) enableMouseTracking() {
	if s.mouse {
		return
	}
	_, _ = fmt.Fprint(s.out, "\x1b[?1000h\x1b[?1002h\x1b[?1006h")
	s.mouse = true
}

func (s *Session) disableMouseTracking() {
	if !s.mouse {
		return
	}
	_, _ = fmt.Fprint(s.out, "\x1b[?1000l\x1b[?1002l\x1b[?1006l")
	s.mouse = false
}

func (s *Session) Size(cols, rows int, reservedRows int, cell CellOption) Layout {
	if cols <= 0 || rows <= 0 {
		cols, rows = fillTerminalSize(cols, rows, s.outFile)
		cols, rows = fillTerminalSize(cols, rows, s.in)
	}
	if cols <= 0 {
		cols = intFromEnv("COLUMNS", 80)
	}
	if rows <= 0 {
		rows = intFromEnv("LINES", 24)
	}
	if reservedRows < 0 {
		reservedRows = 0
	}
	cellWidth, cellHeight := float64(cell.Width), float64(cell.Height)
	if cell.Mode == "auto" && s.measured != nil {
		cellWidth = s.measured.Width
		cellHeight = s.measured.Height
	}
	if cellWidth <= 0 {
		cellWidth = 10
	}
	if cellHeight <= 0 {
		cellHeight = 20
	}
	chromeRows := 0
	if rows > reservedRows+4 {
		chromeRows = reservedRows
	}
	headerRows := 0
	if chromeRows >= 1 {
		headerRows = 1
	}
	footerRows := 0
	if chromeRows >= 2 {
		footerRows = 1
	}
	imageRows := rows - headerRows - footerRows
	if imageRows < 1 {
		imageRows = 1
	}
	return Layout{
		CellHeight:     cellHeight,
		CellWidth:      cellWidth,
		Cols:           cols,
		FooterRows:     footerRows,
		HeaderRows:     headerRows,
		ImageRows:      imageRows,
		ImageTop:       headerRows,
		Rows:           rows,
		ViewportHeight: maxInt(1, int(math.Round(float64(imageRows)*cellHeight))),
		ViewportWidth:  maxInt(1, int(math.Round(float64(cols)*cellWidth))),
	}
}

func (s *Session) DetectCellSize(cell CellOption, timeout time.Duration) (*MeasuredCell, error) {
	if cell.Mode != "auto" || !s.Console || !s.IsTerminal() {
		return nil, nil
	}
	cols, rows := 0, 0
	cols, rows = fillTerminalSize(cols, rows, s.outFile)
	cols, rows = fillTerminalSize(cols, rows, s.in)
	if cols <= 0 || rows <= 0 {
		return nil, nil
	}
	wasMouse := s.mouse
	if wasMouse {
		s.disableMouseTracking()
	}
	defer func() {
		if wasMouse {
			s.enableMouseTracking()
		}
	}()
	width, height, ok, err := s.queryTextAreaPixels(timeout)
	if err != nil || !ok {
		return nil, err
	}
	measured := measuredCellSize(cols, rows, width, height, cell.Width, cell.Height)
	if measured == nil {
		return nil, nil
	}
	s.measured = measured
	return measured, nil
}

func (s *Session) ReadInputs(out chan Input) {
	reader := bufio.NewReader(s.in)
	for {
		b, err := reader.ReadByte()
		if err != nil {
			close(out)
			return
		}
		if b == 0x1b {
			input, ok := readEscape(reader, s.in)
			if ok {
				enqueueInput(out, input)
			} else {
				enqueueInput(out, Input{Key: "Escape"})
			}
			continue
		}
		switch b {
		case 3:
			enqueueInput(out, Input{Key: "Ctrl-c"})
		case 4:
			enqueueInput(out, Input{Key: "Ctrl-d"})
		case 6:
			enqueueInput(out, Input{Key: "Ctrl-f"})
		case 2:
			enqueueInput(out, Input{Key: "Ctrl-b"})
		case 21:
			enqueueInput(out, Input{Key: "Ctrl-u"})
		case 13, 10:
			enqueueInput(out, Input{Key: "Enter"})
		case 127:
			enqueueInput(out, Input{Key: "Backspace"})
		default:
			if b < 0x20 {
				continue
			}
			if b < utf8.RuneSelf {
				enqueueInput(out, Input{Key: string(b), Text: string(b), IsText: true})
				continue
			}
			_ = reader.UnreadByte()
			r, _, err := reader.ReadRune()
			if err == nil {
				enqueueInput(out, Input{Key: string(r), Text: string(r), IsText: true})
			}
		}
	}
}

func enqueueInput(out chan Input, input Input) {
	input.ReceivedAt = time.Now()
	if cap(out) == 0 {
		out <- input
		return
	}
	select {
	case out <- input:
		return
	default:
	}
	select {
	case <-out:
	default:
	}
	select {
	case out <- input:
	default:
	}
}

func (s *Session) queryTextAreaPixels(timeout time.Duration) (int, int, bool, error) {
	if timeout <= 0 {
		timeout = 120 * time.Millisecond
	}
	_, _ = fmt.Fprint(s.out, "\x1b[14t")
	deadline := time.Now().Add(timeout)
	var buffer strings.Builder
	chunk := make([]byte, 64)
	for time.Now().Before(deadline) {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			break
		}
		fds := []unix.PollFd{{
			Fd:     int32(s.in.Fd()),
			Events: unix.POLLIN,
		}}
		n, err := unix.Poll(fds, int(remaining.Milliseconds()))
		if err != nil {
			if err == unix.EINTR {
				continue
			}
			return 0, 0, false, err
		}
		if n == 0 || fds[0].Revents&unix.POLLIN == 0 {
			continue
		}
		read, err := s.in.Read(chunk)
		if err != nil {
			return 0, 0, false, err
		}
		buffer.Write(chunk[:read])
		if width, height, ok := parseTextAreaPixels(buffer.String()); ok {
			return width, height, true, nil
		}
	}
	return 0, 0, false, nil
}

const escapeSequenceWait = 20 * time.Millisecond

func readEscape(reader *bufio.Reader, input *os.File) (Input, bool) {
	b, ok := peekEscapeByte(reader, input)
	if !ok || b != '[' {
		return Input{Key: "Escape"}, true
	}
	_, _ = reader.Discard(1)
	code, ok := readEscapeByte(reader, input)
	if !ok {
		return Input{Key: "Escape"}, true
	}
	if code == '<' {
		var sequence strings.Builder
		for {
			b, ok := readEscapeByte(reader, input)
			if !ok {
				return Input{Key: "Escape"}, true
			}
			sequence.WriteByte(b)
			if b == 'm' || b == 'M' {
				break
			}
		}
		mouse, ok := parseSGRMouse(sequence.String())
		if ok {
			return Input{Mouse: &mouse}, true
		}
		return Input{Key: "Escape"}, true
	}
	switch code {
	case 'A':
		return Input{Key: "ArrowUp"}, true
	case 'B':
		return Input{Key: "ArrowDown"}, true
	case 'C':
		return Input{Key: "ArrowRight"}, true
	case 'D':
		return Input{Key: "ArrowLeft"}, true
	case '3':
		_, _ = readEscapeByte(reader, input)
		return Input{Key: "Delete"}, true
	}
	return Input{Key: "Escape"}, true
}

func peekEscapeByte(reader *bufio.Reader, input *os.File) (byte, bool) {
	if reader.Buffered() == 0 && input != nil && !waitReadable(input, escapeSequenceWait) {
		return 0, false
	}
	data, err := reader.Peek(1)
	if err != nil {
		return 0, false
	}
	return data[0], true
}

func readEscapeByte(reader *bufio.Reader, input *os.File) (byte, bool) {
	if _, ok := peekEscapeByte(reader, input); !ok {
		return 0, false
	}
	b, err := reader.ReadByte()
	if err != nil {
		return 0, false
	}
	return b, true
}

func waitReadable(file *os.File, timeout time.Duration) bool {
	if file == nil {
		return false
	}
	milliseconds := int(timeout.Milliseconds())
	if milliseconds < 1 {
		milliseconds = 1
	}
	fds := []unix.PollFd{{
		Fd:     int32(file.Fd()),
		Events: unix.POLLIN,
	}}
	n, err := unix.Poll(fds, milliseconds)
	return err == nil && n > 0 && fds[0].Revents&unix.POLLIN != 0
}

func parseSGRMouse(sequence string) (Mouse, bool) {
	released := strings.HasSuffix(sequence, "m")
	sequence = strings.TrimSuffix(strings.TrimSuffix(sequence, "M"), "m")
	parts := strings.Split(sequence, ";")
	if len(parts) != 3 {
		return Mouse{}, false
	}
	code, err1 := strconv.Atoi(parts[0])
	x, err2 := strconv.Atoi(parts[1])
	y, err3 := strconv.Atoi(parts[2])
	if err1 != nil || err2 != nil || err3 != nil {
		return Mouse{}, false
	}
	mouse := Mouse{Action: "press", Button: "left", X: x, Y: y}
	if released {
		mouse.Action = "release"
	}
	if code&64 != 0 {
		mouse.Action = "wheel"
		if code&1 != 0 {
			mouse.Button = "wheelDown"
		} else {
			mouse.Button = "wheelUp"
		}
		return mouse, true
	}
	switch code & 3 {
	case 0:
		mouse.Button = "left"
	case 1:
		mouse.Button = "middle"
	case 2:
		mouse.Button = "right"
	}
	return mouse, true
}

func Header(pageURL string, loading bool, width int, edit *AddressEdit, state HeaderState) string {
	if width <= 0 {
		return ""
	}
	var out strings.Builder
	for _, segment := range headerControlSegments(state) {
		appendHeaderSegment(&out, segment.label, width)
	}
	closeWidth := minInt(headerCloseButtonWidth, maxInt(0, width-outVisibleWidth(out.String())))
	loadingWidth := 0
	if loading {
		loadingWidth = minInt(2, maxInt(0, width-outVisibleWidth(out.String())-closeWidth))
	}
	addressWidth := width - outVisibleWidth(out.String()) - loadingWidth - closeWidth
	body := pageURL
	if body == "" {
		body = "about:blank"
	}
	if edit != nil {
		body = editableAddress(edit)
	} else {
		body = " " + body
	}
	if addressWidth > 0 {
		out.WriteString(styleAddressBar(fit(body, addressWidth)))
	}
	if loadingWidth > 0 {
		out.WriteString(styleHeaderButton(fit(" *", loadingWidth)))
	}
	if closeWidth > 0 {
		out.WriteString(styleHeaderButton(fit(" x ", closeWidth)))
	}
	return fit(out.String(), width)
}

func Footer(message string, addressEditing, vimMode, mouseMode bool, width int) string {
	mode := "NORMAL"
	if vimMode {
		mode = "VIM"
	}
	if addressEditing {
		mode = "ADDRESS"
	}
	if message == "" {
		message = defaultFooterMessage(addressEditing, vimMode, mouseMode)
	} else {
		message = styleFooterMessage(message)
	}
	modeBlock := styleFooterMode(centerText(mode, footerModeWidth))
	return fit(modeBlock+"  "+message, width)
}

func defaultFooterMessage(addressEditing, vimMode, mouseMode bool) string {
	if addressEditing {
		return footerHints([]footerHint{
			{key: "Enter", text: "open"},
			{key: "Esc", text: "cancel"},
			{key: "C-c", text: "quit"},
			{key: "arrows", text: "move"},
			{key: "C-u", text: "clear"},
		})
	}
	if vimMode && mouseMode {
		return footerHints([]footerHint{
			{state: "mouse on"},
			{key: "i", text: "normal"},
			{key: "m", text: "hide mouse"},
			{key: "j/k/h/l", text: "scroll"},
			{key: "o", text: "address"},
			{key: "</>", text: "nav"},
			{key: "q/C-c", text: "quit"},
		})
	}
	if vimMode {
		return footerHints([]footerHint{
			{key: "i", text: "normal"},
			{key: "m", text: "mouse"},
			{key: "j/k/h/l", text: "scroll"},
			{key: "o", text: "address"},
			{key: "</>", text: "nav"},
			{key: "+/-/0", text: "zoom"},
			{key: "r/R", text: "redraw/reload"},
			{key: "q/C-c", text: "quit"},
		})
	}
	if mouseMode {
		return footerHints([]footerHint{
			{state: "mouse on"},
			{text: "page keys"},
			{key: "Esc", text: "vim"},
			{key: "C-c", text: "quit"},
			{text: "click move"},
			{text: "repeat click opens"},
		})
	}
	return footerHints([]footerHint{
		{text: "page keys"},
		{key: "Esc", text: "vim"},
		{key: "C-c", text: "quit"},
	})
}

type footerHint struct {
	key   string
	state string
	text  string
}

func footerHints(hints []footerHint) string {
	parts := make([]string, 0, len(hints))
	for _, hint := range hints {
		switch {
		case hint.state != "":
			parts = append(parts, styleFooterState(hint.state))
		case hint.key != "" && hint.text != "":
			parts = append(parts, styleFooterKey(hint.key)+" "+styleFooterText(hint.text))
		case hint.key != "":
			parts = append(parts, styleFooterKey(hint.key))
		case hint.text != "":
			parts = append(parts, styleFooterText(hint.text))
		}
	}
	return strings.Join(parts, styleFooterSeparator(" | "))
}

func BrowserPoint(mouse Mouse, layout Layout) (int, int, bool) {
	col := mouse.X - 1
	row := mouse.Y - 1 - layout.ImageTop
	if col < 0 || row < 0 || col >= layout.Cols || row >= layout.ImageRows {
		return 0, 0, false
	}
	x := clampInt(int((float64(col)+0.5)/float64(layout.Cols)*float64(layout.ViewportWidth)), 0, layout.ViewportWidth-1)
	y := clampInt(int((float64(row)+0.5)/float64(layout.ImageRows)*float64(layout.ViewportHeight)), 0, layout.ViewportHeight-1)
	return x, y, true
}

func HeaderAction(mouse Mouse, layout Layout) string {
	if layout.HeaderRows < 1 || mouse.Y != 1 {
		return ""
	}
	col := mouse.X - 1
	offset := 0
	for _, segment := range headerControlSegments(HeaderState{}) {
		next := offset + segment.width
		if col >= offset && col < next {
			return segment.action
		}
		offset = next
	}
	closeStart := maxInt(offset, layout.Cols-headerCloseButtonWidth)
	if col >= closeStart && col < layout.Cols {
		return "quit"
	}
	if col >= offset && col < closeStart {
		return "address"
	}
	return ""
}

func FooterAction(mouse Mouse, layout Layout) string {
	if layout.FooterRows < 1 || layout.Rows < 1 || mouse.Y != layout.Rows {
		return ""
	}
	col := mouse.X - 1
	if col >= 0 && col < 8 {
		return "navigation"
	}
	return ""
}

type headerControlSegment struct {
	action string
	label  string
	width  int
}

func headerControlSegments(state HeaderState) []headerControlSegment {
	mouseLabel := "○"
	if state.MouseMode {
		mouseLabel = "◉"
	}
	return []headerControlSegment{
		{action: "back", label: styleHeaderButton(" < "), width: 3},
		{label: " ", width: 1},
		{action: "forward", label: styleHeaderButton(" > "), width: 3},
		{label: " ", width: 1},
		{action: "mouse", label: styleHeaderButton(" " + mouseLabel + " "), width: 3},
		{label: " ", width: 1},
	}
}

func appendHeaderSegment(out *strings.Builder, segment string, width int) {
	remaining := width - outVisibleWidth(out.String())
	if remaining <= 0 {
		return
	}
	out.WriteString(clip(segment, remaining))
}

func editableAddress(edit *AddressEdit) string {
	if edit == nil {
		return ""
	}
	text := []rune(edit.Text)
	cursor := edit.Cursor
	if cursor < 0 {
		cursor = 0
	}
	if cursor > len(text) {
		cursor = len(text)
	}
	text = append(text[:cursor], append([]rune("█"), text[cursor:]...)...)
	return " " + string(text)
}

const (
	headerCloseButtonWidth = 3

	ansiReset = "\x1b[0m"

	ansiHeaderButtonStyle    = "\x1b[38;2;235;241;247m\x1b[48;2;46;58;73m"
	ansiAddressBarStyle      = "\x1b[38;2;226;233;240m\x1b[48;2;26;34;45m"
	ansiFooterKeyStyle       = "\x1b[1m\x1b[38;2;127;203;255m"
	ansiFooterMessageStyle   = "\x1b[38;2;246;196;116m"
	ansiFooterModeStyle      = "\x1b[1m\x1b[38;2;18;24;33m\x1b[48;2;127;166;229m"
	ansiFooterSeparatorStyle = "\x1b[38;2;88;101;118m"
	ansiFooterStateStyle     = "\x1b[1m\x1b[38;2;126;211;166m"
	ansiFooterTextStyle      = "\x1b[38;2;188;198;211m"

	footerModeWidth = 8
)

func styleHeaderButton(value string) string {
	return ansiStyle(ansiHeaderButtonStyle, value)
}

func styleAddressBar(value string) string {
	return ansiStyle(ansiAddressBarStyle, value)
}

func styleFooterKey(value string) string {
	return ansiStyle(ansiFooterKeyStyle, value)
}

func styleFooterMessage(value string) string {
	return ansiStyle(ansiFooterMessageStyle, value)
}

func styleFooterMode(value string) string {
	return ansiStyle(ansiFooterModeStyle, value)
}

func styleFooterSeparator(value string) string {
	return ansiStyle(ansiFooterSeparatorStyle, value)
}

func styleFooterState(value string) string {
	return ansiStyle(ansiFooterStateStyle, value)
}

func styleFooterText(value string) string {
	return ansiStyle(ansiFooterTextStyle, value)
}

func ansiStyle(style, value string) string {
	if value == "" {
		return ""
	}
	return style + value + ansiReset
}

func outVisibleWidth(value string) int {
	width := 0
	for i := 0; i < len(value); {
		if next, ok := skipANSI(value, i); ok {
			i = next
			continue
		}
		r, size := utf8.DecodeRuneInString(value[i:])
		if r == utf8.RuneError && size == 0 {
			break
		}
		width++
		i += size
	}
	return width
}

func fit(value string, width int) string {
	if width <= 0 {
		return value
	}
	visibleWidth := outVisibleWidth(value)
	if visibleWidth > width {
		return clip(value, width)
	}
	return value + strings.Repeat(" ", width-visibleWidth)
}

func centerText(value string, width int) string {
	visibleWidth := outVisibleWidth(value)
	if width <= 0 || visibleWidth >= width {
		return fit(value, width)
	}
	left := (width - visibleWidth) / 2
	right := width - visibleWidth - left
	return strings.Repeat(" ", left) + value + strings.Repeat(" ", right)
}

func clip(value string, width int) string {
	if width <= 0 {
		return ""
	}
	var out strings.Builder
	visibleWidth := 0
	hadANSI := false
	for i := 0; i < len(value) && visibleWidth < width; {
		if next, ok := skipANSI(value, i); ok {
			out.WriteString(value[i:next])
			hadANSI = true
			i = next
			continue
		}
		r, size := utf8.DecodeRuneInString(value[i:])
		if r == utf8.RuneError && size == 0 {
			break
		}
		out.WriteRune(r)
		visibleWidth++
		i += size
	}
	clipped := out.String()
	if hadANSI && !strings.HasSuffix(clipped, ansiReset) {
		clipped += ansiReset
	}
	return clipped
}

func skipANSI(value string, index int) (int, bool) {
	if index+1 >= len(value) || value[index] != '\x1b' || value[index+1] != '[' {
		return index, false
	}
	for i := index + 2; i < len(value); i++ {
		if isANSIFinalByte(rune(value[i])) {
			return i + 1, true
		}
	}
	return len(value), true
}

func isANSIFinalByte(r rune) bool {
	return r >= 0x40 && r <= 0x7e && !unicode.IsDigit(r) && r != ';'
}

func stripANSI(value string) string {
	var out strings.Builder
	for i := 0; i < len(value); {
		if next, ok := skipANSI(value, i); ok {
			i = next
			continue
		}
		r, size := utf8.DecodeRuneInString(value[i:])
		if r == utf8.RuneError && size == 0 {
			break
		}
		out.WriteRune(r)
		i += size
	}
	return out.String()
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func fillTerminalSize(cols, rows int, file *os.File) (int, int) {
	if file == nil || !term.IsTerminal(int(file.Fd())) {
		return cols, rows
	}
	width, height, err := term.GetSize(int(file.Fd()))
	if err != nil {
		return cols, rows
	}
	if cols <= 0 {
		cols = width
	}
	if rows <= 0 {
		rows = height
	}
	return cols, rows
}

func intFromEnv(name string, fallback int) int {
	value, err := strconv.Atoi(os.Getenv(name))
	if err != nil || value <= 0 {
		return fallback
	}
	return value
}

func measuredCellSize(cols, rows, pixelWidth, pixelHeight, fallbackWidth, fallbackHeight int) *MeasuredCell {
	if cols <= 0 || rows <= 0 || pixelWidth <= 0 || pixelHeight <= 0 {
		return nil
	}
	physicalWidth := float64(pixelWidth) / float64(cols)
	physicalHeight := float64(pixelHeight) / float64(rows)
	pixelRatio := inferCellPixelRatio(physicalWidth, physicalHeight, fallbackWidth, fallbackHeight)
	return &MeasuredCell{
		Height:         math.Max(1, physicalHeight/pixelRatio),
		PhysicalHeight: physicalHeight,
		PhysicalWidth:  physicalWidth,
		PixelRatio:     pixelRatio,
		Width:          math.Max(1, physicalWidth/pixelRatio),
	}
}

func inferCellPixelRatio(physicalWidth, physicalHeight float64, fallbackWidth, fallbackHeight int) float64 {
	if fallbackWidth <= 0 {
		fallbackWidth = 10
	}
	if fallbackHeight <= 0 {
		fallbackHeight = 20
	}
	widthRatio := physicalWidth / float64(fallbackWidth)
	heightRatio := physicalHeight / float64(fallbackHeight)
	ratio := math.Max(widthRatio, heightRatio)
	if ratio < 1.5 {
		return 1
	}
	return math.Max(1, math.Min(4, math.Round(ratio)))
}

func parseTextAreaPixels(value string) (int, int, bool) {
	match := textAreaPixelsPattern.FindStringSubmatch(value)
	if match == nil {
		return 0, 0, false
	}
	height, err1 := strconv.Atoi(match[1])
	width, err2 := strconv.Atoi(match[2])
	if err1 != nil || err2 != nil || width <= 0 || height <= 0 {
		return 0, 0, false
	}
	return width, height, true
}

func clampInt(value, min, max int) int {
	if value < min {
		return min
	}
	if value > max {
		return max
	}
	return value
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

var textAreaPixelsPattern = regexp.MustCompile(`\x1b\[4;([0-9]+);([0-9]+)t`)
