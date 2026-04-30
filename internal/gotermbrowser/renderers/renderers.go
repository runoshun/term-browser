package renderers

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	randv2 "math/rand/v2"
	"os"
	"strings"
)

type State struct {
	CleanupImageID int
	ImageID        int
	PlacementID    int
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
	if state == nil {
		state = &State{}
	}
	if state.PlacementID == 0 {
		state.PlacementID = 1
	}
	cols := positive(options.Cols, 1)
	rows := positive(options.Rows, 1)
	encoded := base64.StdEncoding.EncodeToString(pngBytes)
	if isKittyPassthrough() {
		state.CleanupImageID = state.ImageID
		state.ImageID = createKittyImageID()
		return renderKittyPlaceholder(encoded, cols, rows, state.ImageID, state.PlacementID, state.CleanupImageID)
	}

	if state.ImageID == 0 {
		state.ImageID = createKittyImageID()
	}
	state.CleanupImageID = state.ImageID
	return renderKittyDirect(encoded, cols, rows, state.ImageID, state.PlacementID), nil
}

func renderKittyDirect(encoded string, cols, rows, imageID, placementID int) string {
	layout := []string{
		fmt.Sprintf("i=%d", imageID),
		fmt.Sprintf("p=%d", placementID),
		"q=2",
		fmt.Sprintf("c=%d", cols),
		fmt.Sprintf("r=%d", rows),
		"C=1",
	}
	return renderKittyChunks(encoded, append([]string{"a=T", "f=100", "t=d", "z=-1"}, layout...), imageID) + cursorAdvance(rows)
}

func renderKittyPlaceholder(encoded string, cols, rows, imageID, placementID, cleanupImageID int) (string, error) {
	if rows > len(rowColumnDiacritics) {
		return "", fmt.Errorf("kitty unicode placeholders support up to %d rows", len(rowColumnDiacritics))
	}
	layout := []string{
		fmt.Sprintf("i=%d", imageID),
		fmt.Sprintf("p=%d", placementID),
		"q=2",
		"U=1",
		fmt.Sprintf("c=%d", cols),
		fmt.Sprintf("r=%d", rows),
	}
	return renderKittyChunks(encoded, append([]string{"a=T", "f=100", "t=d"}, layout...), imageID) +
		renderKittyPlaceholderCells(cols, rows, imageID) +
		renderKittyCleanupByID(cleanupImageID), nil
}

func renderKittyChunks(encoded string, firstPrefix []string, imageID int) string {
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
		var command strings.Builder
		if start == 0 {
			prefix := append([]string{}, firstPrefix...)
			prefix = append(prefix, fmt.Sprintf("m=%d", more))
			command.WriteString("\x1b_G")
			command.WriteString(strings.Join(prefix, ","))
			command.WriteString(";")
		} else {
			command.WriteString("\x1b_G")
			command.WriteString(kittyChunkPrefix(more, imageID))
			command.WriteString(";")
		}
		command.WriteString(encoded[start:end])
		command.WriteString("\x1b\\")
		out.WriteString(wrapKittyPassthrough(command.String()))
	}
	return out.String()
}

func (kittyRenderer) Cleanup(state *State) string {
	if state == nil || state.ImageID == 0 {
		return ""
	}
	return renderKittyCleanupByID(state.ImageID)
}

func kittyChunkPrefix(more, imageID int) string {
	if imageID <= 0 {
		return fmt.Sprintf("m=%d", more)
	}
	return fmt.Sprintf("q=2,m=%d", more)
}

func renderKittyCleanupByID(imageID int) string {
	if imageID <= 0 {
		return ""
	}
	return wrapKittyPassthrough(fmt.Sprintf("\x1b_Ga=d,d=I,i=%d,q=2\x1b\\", imageID))
}

func renderKittyPlaceholderCells(cols, rows, imageID int) string {
	var out strings.Builder
	color := placeholderColor(imageID)
	cell := string(rune(0x10eeee))
	for row := 0; row < rows; row++ {
		if row > 0 {
			out.WriteString("\n")
		}
		out.WriteString(color)
		out.WriteString(cell)
		out.WriteRune(rowColumnDiacritics[row])
		out.WriteString(strings.Repeat(cell, cols-1))
		out.WriteString("\x1b[39m")
	}
	out.WriteString("\n")
	return out.String()
}

func placeholderColor(imageID int) string {
	red := (imageID >> 16) & 0xff
	green := (imageID >> 8) & 0xff
	blue := imageID & 0xff
	return fmt.Sprintf("\x1b[38;2;%d;%d;%dm", red, green, blue)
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

func createKittyImageID() int {
	return randv2.IntN(0xffffff) + 1
}

func cursorAdvance(rows int) string {
	if rows <= 1 {
		return "\n"
	}
	return fmt.Sprintf("\x1b[%dB\n", rows-1)
}

func isKittyPassthrough() bool {
	return os.Getenv("TMUX") != ""
}

func wrapKittyPassthrough(command string) string {
	if !isKittyPassthrough() {
		return command
	}
	return "\x1bPtmux;" + strings.ReplaceAll(command, "\x1b", "\x1b\x1b") + "\x1b\\"
}

var rowColumnDiacritics = []rune{
	0x0305, 0x030d, 0x030e, 0x0310, 0x0312, 0x033d, 0x033e, 0x033f,
	0x0346, 0x034a, 0x034b, 0x034c, 0x0350, 0x0351, 0x0352, 0x0357,
	0x035b, 0x0363, 0x0364, 0x0365, 0x0366, 0x0367, 0x0368, 0x0369,
	0x036a, 0x036b, 0x036c, 0x036d, 0x036e, 0x036f, 0x0483, 0x0484,
	0x0485, 0x0486, 0x0487, 0x0592, 0x0593, 0x0594, 0x0595, 0x0597,
	0x0598, 0x0599, 0x059c, 0x059d, 0x059e, 0x059f, 0x05a0, 0x05a1,
	0x05a8, 0x05a9, 0x05ab, 0x05ac, 0x05af, 0x05c4, 0x0610, 0x0611,
	0x0612, 0x0613, 0x0614, 0x0615, 0x0616, 0x0617, 0x0657, 0x0658,
	0x0659, 0x065a, 0x065b, 0x065d, 0x065e, 0x06d6, 0x06d7, 0x06d8,
	0x06d9, 0x06da, 0x06db, 0x06dc, 0x06df, 0x06e0, 0x06e1, 0x06e2,
	0x06e4, 0x06e7, 0x06e8, 0x06eb, 0x06ec, 0x0730, 0x0732, 0x0733,
	0x0735, 0x0736, 0x073a, 0x073d, 0x073f, 0x0740, 0x0741, 0x0743,
	0x0745, 0x0747, 0x0749, 0x074a, 0x07eb, 0x07ec, 0x07ed, 0x07ee,
	0x07ef, 0x07f0, 0x07f1, 0x07f3, 0x0816, 0x0817, 0x0818, 0x0819,
	0x081b, 0x081c, 0x081d, 0x081e, 0x081f, 0x0820, 0x0821, 0x0822,
	0x0823, 0x0825, 0x0826, 0x0827, 0x0829, 0x082a, 0x082b, 0x082c,
	0x082d, 0x0951, 0x0953, 0x0954, 0x0f82, 0x0f83, 0x0f86, 0x0f87,
	0x135d, 0x135e, 0x135f, 0x17dd, 0x193a, 0x1a17, 0x1a75, 0x1a76,
	0x1a77, 0x1a78, 0x1a79, 0x1a7a, 0x1a7b, 0x1a7c, 0x1b6b, 0x1b6d,
	0x1b6e, 0x1b6f, 0x1b70, 0x1b71, 0x1b72, 0x1b73, 0x1cd0, 0x1cd1,
	0x1cd2, 0x1cda, 0x1cdb, 0x1ce0, 0x1dc0, 0x1dc1, 0x1dc3, 0x1dc4,
	0x1dc5, 0x1dc6, 0x1dc7, 0x1dc8, 0x1dc9, 0x1dcb, 0x1dcc, 0x1dd1,
	0x1dd2, 0x1dd3, 0x1dd4, 0x1dd5, 0x1dd6, 0x1dd7, 0x1dd8, 0x1dd9,
	0x1dda, 0x1ddb, 0x1ddc, 0x1ddd, 0x1dde, 0x1ddf, 0x1de0, 0x1de1,
	0x1de2, 0x1de3, 0x1de4, 0x1de5, 0x1de6, 0x1dfe, 0x20d0, 0x20d1,
	0x20d4, 0x20d5, 0x20d6, 0x20d7, 0x20db, 0x20dc, 0x20e1, 0x20e7,
	0x20e9, 0x20f0, 0x2cef, 0x2cf0, 0x2cf1, 0x2de0, 0x2de1, 0x2de2,
	0x2de3, 0x2de4, 0x2de5, 0x2de6, 0x2de7, 0x2de8, 0x2de9, 0x2dea,
	0x2deb, 0x2dec, 0x2ded, 0x2dee, 0x2def, 0x2df0, 0x2df1, 0x2df2,
	0x2df3, 0x2df4, 0x2df5, 0x2df6, 0x2df7, 0x2df8, 0x2df9, 0x2dfa,
	0x2dfb, 0x2dfc, 0x2dfd, 0x2dfe, 0x2dff, 0xa66f, 0xa67c, 0xa67d,
	0xa6f0, 0xa6f1, 0xa8e0, 0xa8e1, 0xa8e2, 0xa8e3, 0xa8e4, 0xa8e5,
}
