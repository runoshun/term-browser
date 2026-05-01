package terminal

import (
	"strings"
	"testing"
)

func TestHeaderShowsNavigationButtonsWithoutProductLabel(t *testing.T) {
	header := Header("https://example.com", false, 40, nil)
	if strings.Contains(header, "go-term-browser") {
		t.Fatalf("expected header without product label, got %q", header)
	}
	if !strings.HasPrefix(header, " <   >   https://example.com") {
		t.Fatalf("expected navigation buttons and address, got %q", header)
	}
}

func TestHeaderShowsEditableAddress(t *testing.T) {
	header := Header("https://example.com", false, 32, &AddressEdit{Text: "https://example.com", Cursor: 8})
	if !strings.HasPrefix(header, " <   >   https://█example.com") {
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
		{name: "address", x: 9, want: "address"},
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

func TestFooterShowsMouseMode(t *testing.T) {
	footer := Footer("", false, false, true, 80)
	if !strings.Contains(footer, "NORMAL") || !strings.Contains(footer, "mouse on") || !strings.Contains(footer, "repeat click") {
		t.Fatalf("expected virtual mouse footer, got %q", footer)
	}
}

func TestFooterShowsKeyboardToggleAsNormalMode(t *testing.T) {
	footer := Footer("", false, true, false, 80)
	if !strings.Contains(footer, "NORMAL") || strings.Contains(footer, "INPUT") || !strings.Contains(footer, "keyboard on") {
		t.Fatalf("expected keyboard toggle footer, got %q", footer)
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
