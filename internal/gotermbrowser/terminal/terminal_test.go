package terminal

import (
	"bufio"
	"strings"
	"testing"
)

func TestHeaderShowsNavigationButtonsWithoutProductLabel(t *testing.T) {
	header := Header("https://example.com", false, 40, nil, HeaderState{})
	if strings.Contains(header, "go-term-browser") {
		t.Fatalf("expected header without product label, got %q", header)
	}
	if !strings.HasPrefix(header, " <   >  ○ https://example.com") {
		t.Fatalf("expected navigation, mouse, and address controls, got %q", header)
	}
}

func TestHeaderShowsMouseOnState(t *testing.T) {
	header := Header("https://example.com", false, 40, nil, HeaderState{MouseMode: true})
	if !strings.HasPrefix(header, " <   >  ◉ https://example.com") {
		t.Fatalf("expected mouse-on control, got %q", header)
	}
}

func TestHeaderShowsEditableAddress(t *testing.T) {
	header := Header("https://example.com", false, 32, &AddressEdit{Text: "https://example.com", Cursor: 8}, HeaderState{})
	if !strings.HasPrefix(header, " <   >  ○ https://█example.com") {
		t.Fatalf("expected editable address cursor, got %q", header)
	}
}

func TestHeaderActionMatchesNavigationButtonColumns(t *testing.T) {
	layout := Layout{Cols: 40, HeaderRows: 1}
	cases := []struct {
		name string
		x    int
		want string
	}{
		{name: "back", x: 2, want: "back"},
		{name: "back spacer", x: 4, want: ""},
		{name: "forward", x: 6, want: "forward"},
		{name: "forward spacer", x: 8, want: ""},
		{name: "mouse", x: 9, want: "mouse"},
		{name: "address", x: 10, want: "address"},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			if got := HeaderAction(Mouse{X: tt.x, Y: 1}, layout); got != tt.want {
				t.Fatalf("HeaderAction() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestHeaderActionIsDisabledWhenHeaderHidden(t *testing.T) {
	if got := HeaderAction(Mouse{X: 2, Y: 1}, Layout{Cols: 40}); got != "" {
		t.Fatalf("HeaderAction() = %q, want empty when header is hidden", got)
	}
}

func TestFooterActionMatchesModeColumns(t *testing.T) {
	layout := Layout{Cols: 40, FooterRows: 1, Rows: 10}
	cases := []struct {
		name string
		x    int
		y    int
		want string
	}{
		{name: "mode", x: 2, y: 10, want: "navigation"},
		{name: "mode edge", x: 8, y: 10, want: "navigation"},
		{name: "footer message", x: 9, y: 10, want: ""},
		{name: "not footer", x: 2, y: 9, want: ""},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			if got := FooterAction(Mouse{X: tt.x, Y: tt.y}, layout); got != tt.want {
				t.Fatalf("FooterAction() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestFooterActionIsDisabledWhenFooterHidden(t *testing.T) {
	if got := FooterAction(Mouse{X: 2, Y: 10}, Layout{Cols: 40, Rows: 10}); got != "" {
		t.Fatalf("FooterAction() = %q, want empty when footer is hidden", got)
	}
}

func TestFooterShowsVimMode(t *testing.T) {
	footer := Footer("", false, true, false, 80)
	if !strings.Contains(footer, "VIM") || !strings.Contains(footer, "j/k/h/l") || !strings.Contains(footer, "i normal") {
		t.Fatalf("expected vim footer, got %q", footer)
	}
}

func TestFooterShowsNormalMode(t *testing.T) {
	footer := Footer("", false, false, false, 80)
	if !strings.Contains(footer, "NORMAL") || strings.Contains(footer, "INPUT") || !strings.Contains(footer, "page keys") || !strings.Contains(footer, "Esc vim") {
		t.Fatalf("expected normal footer, got %q", footer)
	}
}

func TestFooterCombinesNormalModeAndMouse(t *testing.T) {
	footer := Footer("", false, false, true, 80)
	if !strings.Contains(footer, "NORMAL") || !strings.Contains(footer, "mouse on") || !strings.Contains(footer, "repeat click") {
		t.Fatalf("expected normal mouse footer, got %q", footer)
	}
}

func TestFooterCombinesVimModeAndMouse(t *testing.T) {
	footer := Footer("", false, true, true, 80)
	if !strings.Contains(footer, "VIM") || !strings.Contains(footer, "mouse on") || !strings.Contains(footer, "m hide mouse") {
		t.Fatalf("expected vim mouse footer, got %q", footer)
	}
}

func TestBrowserPointUsesCellCenter(t *testing.T) {
	layout := Layout{
		Cols:           10,
		ImageRows:      5,
		ImageTop:       1,
		ViewportHeight: 100,
		ViewportWidth:  100,
	}
	x, y, ok := BrowserPoint(Mouse{X: 1, Y: 2}, layout)
	if !ok {
		t.Fatal("expected browser point")
	}
	if x != 5 || y != 10 {
		t.Fatalf("BrowserPoint() = %d,%d, want 5,10", x, y)
	}
}

func TestReadEscapeReturnsStandaloneWithoutConsumingNextKey(t *testing.T) {
	reader := bufio.NewReader(strings.NewReader("q"))
	input, ok := readEscape(reader, nil)
	if !ok || input.Key != "Escape" {
		t.Fatalf("readEscape() = %+v,%v, want Escape,true", input, ok)
	}
	next, err := reader.ReadByte()
	if err != nil || next != 'q' {
		t.Fatalf("expected next key to remain queued, got %q, %v", next, err)
	}
}

func TestReadEscapeParsesArrow(t *testing.T) {
	input, ok := readEscape(bufio.NewReader(strings.NewReader("[A")), nil)
	if !ok || input.Key != "ArrowUp" {
		t.Fatalf("readEscape() = %+v,%v, want ArrowUp,true", input, ok)
	}
}

func TestReadEscapeParsesSGRMouse(t *testing.T) {
	input, ok := readEscape(bufio.NewReader(strings.NewReader("[<65;10;5M")), nil)
	if !ok || input.Mouse == nil || input.Mouse.Action != "wheel" || input.Mouse.Button != "wheelDown" {
		t.Fatalf("readEscape() = %+v,%v, want wheelDown mouse", input, ok)
	}
}

func TestMeasuredCellSizeInfersPixelRatio(t *testing.T) {
	measured := measuredCellSize(80, 24, 1600, 960, 10, 20)
	if measured == nil {
		t.Fatal("expected measured cell")
	}
	if measured.PixelRatio != 2 || measured.Width != 10 || measured.Height != 20 {
		t.Fatalf("unexpected measured cell: %+v", measured)
	}
}

func TestParseTextAreaPixels(t *testing.T) {
	width, height, ok := parseTextAreaPixels("\x1b[4;900;1440t")
	if !ok || width != 1440 || height != 900 {
		t.Fatalf("parseTextAreaPixels() = %d,%d,%v, want 1440,900,true", width, height, ok)
	}
}

func TestLayoutHidesChromeWhenPaneIsTiny(t *testing.T) {
	layout := (&Session{}).Size(80, 6, 2, CellOption{})
	if layout.HeaderRows != 0 || layout.FooterRows != 0 || layout.ImageTop != 0 || layout.ImageRows != 6 {
		t.Fatalf("unexpected tiny layout: %+v", layout)
	}
}

func TestLayoutUsesPaneRowsForChromeAndImage(t *testing.T) {
	session := &Session{measured: &MeasuredCell{Width: 9, Height: 18}}
	layout := session.Size(80, 18, 2, CellOption{Mode: "auto"})
	if layout.HeaderRows != 1 || layout.FooterRows != 1 || layout.ImageTop != 1 || layout.ImageRows != 16 {
		t.Fatalf("unexpected layout: %+v", layout)
	}
	if layout.ViewportWidth != 720 || layout.ViewportHeight != 288 {
		t.Fatalf("unexpected viewport: %+v", layout)
	}
}
