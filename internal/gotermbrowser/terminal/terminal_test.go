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
	layout := Layout{Cols: 40}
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
