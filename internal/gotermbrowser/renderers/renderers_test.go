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
	renderer, err := New("kitty")
	if err != nil {
		t.Fatal(err)
	}
	state := &State{}
	output, err := renderer.Render(testPNG(t), Options{Cols: 12, Rows: 3}, state)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(output, "c=12,r=3") {
		t.Fatalf("expected kitty placement dimensions, got %q", output[:min(len(output), 80)])
	}
	if !strings.HasSuffix(output, "\n\n\n") {
		t.Fatal("expected kitty renderer to advance rows after image")
	}
	if cleanup := renderer.Cleanup(state); !strings.Contains(cleanup, "a=d") {
		t.Fatalf("expected cleanup delete action, got %q", cleanup)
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
