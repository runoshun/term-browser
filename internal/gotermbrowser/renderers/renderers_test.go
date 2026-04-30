package renderers

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"strings"
	"testing"
)

func TestTextRenderersProduceOutput(t *testing.T) {
	pngBytes := testPNG(t)
	for _, name := range []string{"block", "quadrant", "braille"} {
		renderer, err := New(name)
		if err != nil {
			t.Fatal(err)
		}
		output, err := renderer.Render(pngBytes, Options{Cols: 4, Rows: 2}, &State{})
		if err != nil {
			t.Fatalf("%s render failed: %v", name, err)
		}
		if strings.TrimSpace(stripANSI(output)) == "" {
			t.Fatalf("%s produced empty output", name)
		}
	}
}

func TestImageRenderersProduceEscapeSequences(t *testing.T) {
	pngBytes := testPNG(t)
	for _, name := range []string{"kitty", "iterm2"} {
		renderer, err := New(name)
		if err != nil {
			t.Fatal(err)
		}
		output, err := renderer.Render(pngBytes, Options{}, &State{})
		if err != nil {
			t.Fatalf("%s render failed: %v", name, err)
		}
		if !strings.Contains(output, "\x1b") {
			t.Fatalf("%s output does not contain an escape sequence", name)
		}
	}
}

func TestKittyRendererUsesPlacementAndCleanup(t *testing.T) {
	t.Setenv("TMUX", "")
	renderer, err := New("kitty")
	if err != nil {
		t.Fatal(err)
	}
	state := &State{ImageID: 42, PlacementID: 9}
	output, err := renderer.Render(testPNG(t), Options{Cols: 12, Rows: 3}, state)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(output, "\x1b_Ga=T,f=100,t=d,z=-1,i=42,p=9,q=2,c=12,r=3,C=1,m=0;") {
		t.Fatalf("expected kitty direct placement prefix, got %q", output[:min(len(output), 120)])
	}
	if !strings.HasSuffix(output, "\x1b[2B\n") {
		t.Fatal("expected kitty renderer to advance rows after image")
	}
	if cleanup := renderer.Cleanup(state); cleanup != "\x1b_Ga=d,d=I,i=42,q=2\x1b\\" {
		t.Fatalf("expected cleanup delete action, got %q", cleanup)
	}
}

func TestKittyRendererUsesTmuxPlaceholders(t *testing.T) {
	t.Setenv("TMUX", "/tmp/tmux-test")
	renderer, err := New("kitty")
	if err != nil {
		t.Fatal(err)
	}
	state := &State{ImageID: 42, PlacementID: 7}
	output, err := renderer.Render(testPNG(t), Options{Cols: 4, Rows: 2}, state)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(output, "\x1bPtmux;\x1b\x1b_G") {
		t.Fatalf("expected kitty command to use tmux passthrough, got %q", output[:min(len(output), 80)])
	}
	if !strings.Contains(output, "U=1,c=4,r=2") {
		t.Fatalf("expected kitty unicode placeholder layout, got %q", output[:min(len(output), 160)])
	}
	if !strings.Contains(output, string(rune(0x10eeee))) {
		t.Fatal("expected kitty placeholder cells")
	}
	if !strings.Contains(output, "a=d,d=I,i=42,q=2") {
		t.Fatal("expected previous kitty image cleanup")
	}
	if state.ImageID == 42 || state.CleanupImageID != 42 {
		t.Fatalf("expected tmux render to rotate image ids, got image=%d cleanup=%d", state.ImageID, state.CleanupImageID)
	}
}

func testPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 4, 4))
	for y := 0; y < 4; y++ {
		for x := 0; x < 4; x++ {
			img.Set(x, y, color.RGBA{R: uint8(x * 60), G: uint8(y * 60), B: 160, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func stripANSI(value string) string {
	var out strings.Builder
	escaping := false
	for i := 0; i < len(value); i++ {
		c := value[i]
		if escaping {
			if (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') {
				escaping = false
			}
			continue
		}
		if c == '\x1b' {
			escaping = true
			continue
		}
		out.WriteByte(c)
	}
	return out.String()
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
