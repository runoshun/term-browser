package terminal

import (
	"bufio"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"unicode/utf8"

	"golang.org/x/term"
)

type CellOption struct {
	Mode   string
	Width  int
	Height int
}

type Layout struct {
	CellHeight     int
	CellWidth      int
	Cols           int
	FooterRows     int
	HeaderRows     int
	ImageRows      int
	ImageTop       int
	Rows           int
	ViewportHeight int
	ViewportWidth  int
}

type AddressEdit struct {
	Cursor int
	Text   string
}

type Input struct {
	Key      string
	Mouse    *Mouse
	Text     string
	IsText   bool
	IsResize bool
}

type Mouse struct {
	Action string
	Button string
	X      int
	Y      int
}

type Session struct {
	in      *os.File
	out     io.Writer
	outFile *os.File
	old     *term.State
	raw     bool
	Alt     bool
	Console bool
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
	_, _ = fmt.Fprint(s.out, "\x1b[?1000h\x1b[?1002h\x1b[?1006h\x1b[?25l")
	return nil
}

func (s *Session) Close() {
	if s.Console && s.IsTerminal() {
		_, _ = fmt.Fprint(s.out, "\x1b[?1000l\x1b[?1002l\x1b[?1006l\x1b[?25h\x1b[0m")
		if s.Alt {
			_, _ = fmt.Fprint(s.out, "\x1b[?1049l")
		}
	}
	if s.raw && s.old != nil {
		_ = term.Restore(int(s.in.Fd()), s.old)
	}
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
	cellWidth, cellHeight := cell.Width, cell.Height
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
		ViewportHeight: imageRows * cellHeight,
		ViewportWidth:  cols * cellWidth,
	}
}

func (s *Session) ReadInputs(out chan<- Input) {
	reader := bufio.NewReader(s.in)
	for {
		b, err := reader.ReadByte()
		if err != nil {
			close(out)
			return
		}
		if b == 0x1b {
			input, ok := readEscape(reader)
			if ok {
				out <- input
			} else {
				out <- Input{Key: "Escape"}
			}
			continue
		}
		switch b {
		case 3:
			out <- Input{Key: "Ctrl-c"}
		case 4:
			out <- Input{Key: "Ctrl-d"}
		case 6:
			out <- Input{Key: "Ctrl-f"}
		case 2:
			out <- Input{Key: "Ctrl-b"}
		case 21:
			out <- Input{Key: "Ctrl-u"}
		case 13, 10:
			out <- Input{Key: "Enter"}
		case 127:
			out <- Input{Key: "Backspace"}
		default:
			if b < 0x20 {
				continue
			}
			if b < utf8.RuneSelf {
				out <- Input{Key: string(b), Text: string(b), IsText: true}
				continue
			}
			_ = reader.UnreadByte()
			r, _, err := reader.ReadRune()
			if err == nil {
				out <- Input{Key: string(r), Text: string(r), IsText: true}
			}
		}
	}
}

func readEscape(reader *bufio.Reader) (Input, bool) {
	next, err := reader.Peek(2)
	if err == nil && len(next) == 2 && next[0] == '[' && next[1] == '<' {
		_, _ = reader.Discard(2)
		var sequence strings.Builder
		for {
			b, err := reader.ReadByte()
			if err != nil {
				return Input{}, false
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
	}
	b, err := reader.ReadByte()
	if err != nil {
		return Input{}, false
	}
	if b != '[' {
		return Input{Key: "Escape"}, true
	}
	code, err := reader.ReadByte()
	if err != nil {
		return Input{}, false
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
		_, _ = reader.ReadByte()
		return Input{Key: "Delete"}, true
	}
	return Input{Key: "Escape"}, true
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

func Header(pageURL string, loading bool, width int, edit *AddressEdit) string {
	if width <= 0 {
		return ""
	}
	var out strings.Builder
	appendHeaderSegment(&out, " < ", width)
	appendHeaderSegment(&out, " ", width)
	appendHeaderSegment(&out, " > ", width)
	appendHeaderSegment(&out, " ", width)
	loadingWidth := 0
	if loading {
		loadingWidth = minInt(2, width-outVisibleWidth(out.String()))
	}
	addressWidth := width - outVisibleWidth(out.String()) - loadingWidth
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
		out.WriteString(fit(body, addressWidth))
	}
	if loadingWidth > 0 {
		out.WriteString(fit(" *", loadingWidth))
	}
	return fit(out.String(), width)
}

func Footer(message string, addressEditing, inputMode bool, width int) string {
	mode := "NORMAL"
	if inputMode {
		mode = "INPUT"
	}
	if addressEditing {
		mode = "ADDRESS"
	}
	if message == "" {
		if addressEditing {
			message = "Enter open | Esc cancel | arrows move | C-u clear"
		} else if inputMode {
			message = "typing to page | Esc normal"
		} else {
			message = "i input | j/k/h/l scroll | o address | </> nav | +/-/0 zoom | r/R redraw/reload | q quit"
		}
	}
	return fit(" "+mode+"  "+message, width)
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
	if col >= 0 && col < 3 {
		return "back"
	}
	if col >= 4 && col < 7 {
		return "forward"
	}
	if col >= 8 && col < layout.Cols {
		return "address"
	}
	return ""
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

func outVisibleWidth(value string) int {
	return len([]rune(value))
}

func fit(value string, width int) string {
	if width <= 0 {
		return value
	}
	runes := []rune(value)
	if len(runes) > width {
		return string(runes[:width])
	}
	return value + strings.Repeat(" ", width-len(runes))
}

func clip(value string, width int) string {
	if width <= 0 {
		return ""
	}
	runes := []rune(value)
	if len(runes) > width {
		return string(runes[:width])
	}
	return value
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

func clampInt(value, min, max int) int {
	if value < min {
		return min
	}
	if value > max {
		return max
	}
	return value
}
