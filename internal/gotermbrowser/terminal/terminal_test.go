package terminal

import (
	"bufio"
	"strings"
	"testing"
	"time"
)

func TestHeaderShowsNavigationButtonsWithoutProductLabel(t *testing.T) {
	header := Header("https://example.com", false, 40, nil, HeaderState{})
	plain := stripANSI(header)
	if strings.Contains(plain, "term-browser") {
		t.Fatalf("expected header without product label, got %q", plain)
	}
	if !strings.HasPrefix(plain, " <   >   ○   https://example.com") {
		t.Fatalf("expected navigation, mouse, and address controls, got %q", plain)
	}
	if !strings.HasSuffix(plain, " x ") {
		t.Fatalf("expected close button at right edge, got %q", plain)
	}
	if !strings.Contains(header, ansiHeaderButtonStyle) || !strings.Contains(header, ansiAddressBarStyle) {
		t.Fatalf("expected styled header controls and address bar, got %q", header)
	}
	if got := outVisibleWidth(header); got != 40 {
		t.Fatalf("outVisibleWidth(header) = %d, want 40", got)
	}
}

func TestHeaderShowsMouseOnState(t *testing.T) {
	header := Header("https://example.com", false, 40, nil, HeaderState{MouseMode: true})
	if !strings.HasPrefix(stripANSI(header), " <   >   ◉   https://example.com") {
		t.Fatalf("expected mouse-on control, got %q", stripANSI(header))
	}
}

func TestHeaderShowsEditableAddress(t *testing.T) {
	header := Header("https://example.com", false, 32, &AddressEdit{Text: "https://example.com", Cursor: 8}, HeaderState{})
	if !strings.HasPrefix(stripANSI(header), " <   >   ○   https://█example") {
		t.Fatalf("expected editable address cursor, got %q", stripANSI(header))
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
		{name: "mouse left padding", x: 9, want: "mouse"},
		{name: "mouse", x: 10, want: "mouse"},
		{name: "mouse right padding", x: 11, want: "mouse"},
		{name: "mouse spacer", x: 12, want: ""},
		{name: "address", x: 13, want: "address"},
		{name: "address right edge", x: 37, want: "address"},
		{name: "close left padding", x: 38, want: "quit"},
		{name: "close", x: 39, want: "quit"},
		{name: "close right padding", x: 40, want: "quit"},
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
		{name: "footer gap", x: 9, y: 10, want: ""},
		{name: "footer message", x: 11, y: 10, want: ""},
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
	plain := stripANSI(footer)
	if !strings.HasPrefix(plain, "  VIM     i normal") || !strings.Contains(plain, "j/k/h/l") {
		t.Fatalf("expected vim footer, got %q", plain)
	}
	if !strings.Contains(footer, ansiFooterModeStyle) || !strings.Contains(footer, ansiFooterKeyStyle) || !strings.Contains(footer, ansiFooterTextStyle) {
		t.Fatalf("expected styled footer mode, keys, and descriptions, got %q", footer)
	}
	if got := outVisibleWidth(footer); got != 80 {
		t.Fatalf("outVisibleWidth(footer) = %d, want 80", got)
	}
}

func TestFooterShowsNormalMode(t *testing.T) {
	footer := Footer("", false, false, false, 80)
	plain := stripANSI(footer)
	if !strings.HasPrefix(plain, " NORMAL   page keys") || strings.Contains(plain, "INPUT") || !strings.Contains(plain, "Esc vim") {
		t.Fatalf("expected normal footer, got %q", plain)
	}
}

func TestFooterCombinesNormalModeAndMouse(t *testing.T) {
	footer := Footer("", false, false, true, 80)
	plain := stripANSI(footer)
	if !strings.Contains(plain, "NORMAL") || !strings.Contains(plain, "mouse on") || !strings.Contains(plain, "repeat click") {
		t.Fatalf("expected normal mouse footer, got %q", plain)
	}
}

func TestFooterCombinesVimModeAndMouse(t *testing.T) {
	footer := Footer("", false, true, true, 80)
	plain := stripANSI(footer)
	if !strings.Contains(plain, "VIM") || !strings.Contains(plain, "mouse on") || !strings.Contains(plain, "m hide mouse") {
		t.Fatalf("expected vim mouse footer, got %q", plain)
	}
}

func TestANSIWidthAndClipIgnoreEscapeSequences(t *testing.T) {
	styled := styleHeaderButton(" abc ")
	if got := outVisibleWidth(styled); got != 5 {
		t.Fatalf("outVisibleWidth() = %d, want 5", got)
	}
	clipped := clip(styled, 3)
	if plain := stripANSI(clipped); plain != " ab" {
		t.Fatalf("clip() plain = %q, want %q", plain, " ab")
	}
	if !strings.HasSuffix(clipped, ansiReset) {
		t.Fatalf("expected clipped styled text to end with reset, got %q", clipped)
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

func TestEnqueueInputTimestampsAndDropsOldestWhenFull(t *testing.T) {
	inputs := make(chan Input, 1)
	enqueueInput(inputs, Input{Key: "j"})
	first := <-inputs
	if first.ReceivedAt.IsZero() || time.Since(first.ReceivedAt) > time.Second {
		t.Fatalf("expected fresh timestamp, got %+v", first)
	}
	inputs <- Input{Key: "old"}
	enqueueInput(inputs, Input{Key: "new"})
	got := <-inputs
	if got.Key != "new" {
		t.Fatalf("expected newest input to replace oldest, got %+v", got)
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
