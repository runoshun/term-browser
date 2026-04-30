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

func TestLayoutHidesChromeWhenPaneIsTiny(t *testing.T) {
	layout := (&Session{}).Size(80, 6, 2, CellOption{})
	if layout.HeaderRows != 0 || layout.FooterRows != 0 || layout.ImageTop != 0 || layout.ImageRows != 6 {
		t.Fatalf("unexpected tiny layout: %+v", layout)
	}
}

func TestLayoutUsesPaneRowsForChromeAndImage(t *testing.T) {
	layout := (&Session{}).Size(80, 18, 2, CellOption{})
	if layout.HeaderRows != 1 || layout.FooterRows != 1 || layout.ImageTop != 1 || layout.ImageRows != 16 {
		t.Fatalf("unexpected layout: %+v", layout)
	}
}
