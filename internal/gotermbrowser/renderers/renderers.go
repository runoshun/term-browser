package renderers

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"strings"
)

type State struct {
	ImageID     int
	PlacementID int
}

type Options struct {
	Cols           int
	Rows           int
	ViewportWidth  int
	ViewportHeight int
}

type Renderer interface {
	Name() string
	Render(pngBytes []byte, options Options, state *State) (string, error)
	Cleanup(state *State) string
}

func New(name string) (Renderer, error) {
	switch strings.ToLower(name) {
	case "", "auto":
		return New(DetectAuto())
	case "kitty":
		return kittyRenderer{}, nil
	case "iterm2":
		return iterm2Renderer{}, nil
	case "block":
		return textRenderer{name: "block", mode: "block"}, nil
	case "quadrant":
		return textRenderer{name: "quadrant", mode: "quadrant"}, nil
	case "braille":
		return textRenderer{name: "braille", mode: "braille"}, nil
	case "sixel":
		return nil, fmt.Errorf("renderer sixel is not supported by go-term-browser")
	default:
		return nil, fmt.Errorf("unknown renderer: %s", name)
	}
}

func DetectAuto() string {
	term := strings.ToLower(os.Getenv("TERM"))
	program := strings.ToLower(os.Getenv("TERM_PROGRAM"))
	if os.Getenv("KITTY_WINDOW_ID") != "" || strings.Contains(term, "kitty") || strings.Contains(term, "ghostty") {
		return "kitty"
	}
	if strings.Contains(program, "iterm") || os.Getenv("ITERM_SESSION_ID") != "" {
		return "iterm2"
	}
	return "block"
}

type kittyRenderer struct{}

func (kittyRenderer) Name() string { return "kitty" }

func (kittyRenderer) Render(pngBytes []byte, options Options, state *State) (string, error) {
	if len(pngBytes) == 0 {
		return "", fmt.Errorf("kitty renderer received empty PNG")
	}
	if state.ImageID == 0 {
		state.ImageID = 1
	}
	encoded := base64.StdEncoding.EncodeToString(pngBytes)
	const chunkSize = 4096
	var out strings.Builder
	for start := 0; start < len(encoded); start += chunkSize {
		end := start + chunkSize
		if end > len(encoded) {
			end = len(encoded)
		}
		more := 0
		if end < len(encoded) {
			more = 1
		}
		if start == 0 {
			out.WriteString(fmt.Sprintf("\x1b_Gf=100,a=T,i=%d,m=%d,c=%d,r=%d;", state.ImageID, more, positive(options.Cols, 1), positive(options.Rows, 1)))
		} else {
			out.WriteString(fmt.Sprintf("\x1b_Gm=%d;", more))
		}
		out.WriteString(encoded[start:end])
		out.WriteString("\x1b\\")
	}
	out.WriteString(strings.Repeat("\n", positive(options.Rows, 1)))
	return out.String(), nil
}

func (kittyRenderer) Cleanup(state *State) string {
	if state == nil || state.ImageID == 0 {
		return ""
	}
	return fmt.Sprintf("\x1b_Ga=d,d=i,i=%d;\x1b\\", state.ImageID)
}

type iterm2Renderer struct{}

func (iterm2Renderer) Name() string { return "iterm2" }

func (iterm2Renderer) Render(pngBytes []byte, options Options, _ *State) (string, error) {
	if len(pngBytes) == 0 {
		return "", fmt.Errorf("iterm2 renderer received empty PNG")
	}
	encoded := base64.StdEncoding.EncodeToString(pngBytes)
	return fmt.Sprintf("\x1b]1337;File=inline=1;size=%d:%s\a%s", len(pngBytes), encoded, strings.Repeat("\n", positive(options.Rows, 1))), nil
}

func (iterm2Renderer) Cleanup(_ *State) string { return "" }

type textRenderer struct {
	name string
	mode string
}

func (r textRenderer) Name() string { return r.name }

func (r textRenderer) Cleanup(_ *State) string { return "" }

func (r textRenderer) Render(pngBytes []byte, options Options, _ *State) (string, error) {
	img, err := decodePNG(pngBytes)
	if err != nil {
		return "", err
	}
	cols := options.Cols
	rows := options.Rows
	if cols <= 0 {
		cols = 80
	}
	if rows <= 0 {
		rows = 24
	}
	switch r.mode {
	case "braille":
		return renderBraille(img, cols, rows), nil
	case "quadrant":
		return renderQuadrant(img, cols, rows), nil
	default:
		return renderBlock(img, cols, rows), nil
	}
}

func decodePNG(data []byte) (image.Image, error) {
	if len(data) == 0 {
		return nil, fmt.Errorf("renderer received empty PNG")
	}
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("decode PNG: %w", err)
	}
	return img, nil
}

func renderBlock(img image.Image, cols, rows int) string {
	bounds := img.Bounds()
	var out strings.Builder
	for row := 0; row < rows; row++ {
		yTop := sampleY(bounds, row*2, rows*2)
		yBottom := sampleY(bounds, row*2+1, rows*2)
		for col := 0; col < cols; col++ {
			x := sampleX(bounds, col, cols)
			fg := rgb(img.At(x, yTop))
			bg := rgb(img.At(x, yBottom))
			out.WriteString(fmt.Sprintf("\x1b[38;2;%d;%d;%dm\x1b[48;2;%d;%d;%dm▀", fg.R, fg.G, fg.B, bg.R, bg.G, bg.B))
		}
		out.WriteString("\x1b[0m\n")
	}
	return out.String()
}

func renderQuadrant(img image.Image, cols, rows int) string {
	bounds := img.Bounds()
	var out strings.Builder
	for row := 0; row < rows; row++ {
		for col := 0; col < cols; col++ {
			x := sampleX(bounds, col*2, cols*2)
			y := sampleY(bounds, row*2, rows*2)
			c := rgb(img.At(x, y))
			char := quadrantChar(bright(img.At(sampleX(bounds, col*2, cols*2), sampleY(bounds, row*2, rows*2))) > 128,
				bright(img.At(sampleX(bounds, col*2+1, cols*2), sampleY(bounds, row*2, rows*2))) > 128,
				bright(img.At(sampleX(bounds, col*2, cols*2), sampleY(bounds, row*2+1, rows*2))) > 128,
				bright(img.At(sampleX(bounds, col*2+1, cols*2), sampleY(bounds, row*2+1, rows*2))) > 128)
			out.WriteString(fmt.Sprintf("\x1b[38;2;%d;%d;%dm%s", c.R, c.G, c.B, char))
		}
		out.WriteString("\x1b[0m\n")
	}
	return out.String()
}

func renderBraille(img image.Image, cols, rows int) string {
	bounds := img.Bounds()
	var out strings.Builder
	for row := 0; row < rows; row++ {
		for col := 0; col < cols; col++ {
			mask := 0
			var c RGB
			for py := 0; py < 4; py++ {
				for px := 0; px < 2; px++ {
					x := sampleX(bounds, col*2+px, cols*2)
					y := sampleY(bounds, row*4+py, rows*4)
					if px == 0 && py == 0 {
						c = rgb(img.At(x, y))
					}
					if bright(img.At(x, y)) > 128 {
						mask |= brailleDot(px, py)
					}
				}
			}
			out.WriteString(fmt.Sprintf("\x1b[38;2;%d;%d;%dm%c", c.R, c.G, c.B, rune(0x2800+mask)))
		}
		out.WriteString("\x1b[0m\n")
	}
	return out.String()
}

type RGB struct{ R, G, B int }

func rgb(c color.Color) RGB {
	r, g, b, _ := c.RGBA()
	return RGB{int(r >> 8), int(g >> 8), int(b >> 8)}
}

func bright(c color.Color) int {
	v := rgb(c)
	return int(math.Round(0.299*float64(v.R) + 0.587*float64(v.G) + 0.114*float64(v.B)))
}

func sampleX(bounds image.Rectangle, x, width int) int {
	if width <= 1 {
		return bounds.Min.X
	}
	return bounds.Min.X + clamp(int((float64(x)+0.5)/float64(width)*float64(bounds.Dx())), 0, bounds.Dx()-1)
}

func sampleY(bounds image.Rectangle, y, height int) int {
	if height <= 1 {
		return bounds.Min.Y
	}
	return bounds.Min.Y + clamp(int((float64(y)+0.5)/float64(height)*float64(bounds.Dy())), 0, bounds.Dy()-1)
}

func clamp(value, min, max int) int {
	if value < min {
		return min
	}
	if value > max {
		return max
	}
	return value
}

func quadrantChar(tl, tr, bl, br bool) string {
	mask := 0
	if tl {
		mask |= 1
	}
	if tr {
		mask |= 2
	}
	if bl {
		mask |= 4
	}
	if br {
		mask |= 8
	}
	chars := []string{" ", "▘", "▝", "▀", "▖", "▌", "▞", "▛", "▗", "▚", "▐", "▜", "▄", "▙", "▟", "█"}
	return chars[mask]
}

func brailleDot(x, y int) int {
	table := [][]int{
		{0x01, 0x08},
		{0x02, 0x10},
		{0x04, 0x20},
		{0x40, 0x80},
	}
	return table[y][x]
}

func positive(value, fallback int) int {
	if value > 0 {
		return value
	}
	return fallback
}
