package cli

import (
	"encoding/json"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

type CellOption struct {
	Mode   string
	Width  int
	Height int
}

type Options struct {
	AltScreen            string
	BrowserLaunchOptions map[string]any
	BrowserPath          string
	CDPPort              int
	CDPURL               string
	Cell                 CellOption
	ClearEachFrame       bool
	Cols                 int
	Console              bool
	DeviceScaleFactor    float64
	Display              bool
	Frames               int
	Headless             bool
	Help                 bool
	Interval             time.Duration
	KeyScrollPixels      int
	Locale               string
	NavigationTimeout    time.Duration
	ProfileDir           string
	Renderer             string
	ReservedRows         int
	Rows                 int
	Session              string
	Target               string
	Timezone             string
	WheelScrollPixels    int
}

func DefaultOptions() Options {
	return Options{
		AltScreen:            "auto",
		BrowserLaunchOptions: map[string]any{},
		BrowserPath:          firstNonEmpty(os.Getenv("TERM_BROWSER_BROWSER_PATH"), os.Getenv("CHROME_PATH"), os.Getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH")),
		CDPPort:              positiveIntFromEnv("TERM_BROWSER_CDP_PORT", 0),
		CDPURL:               strings.TrimSpace(os.Getenv("TERM_BROWSER_CDP_URL")),
		Cell:                 CellOption{Mode: "auto", Width: 10, Height: 20},
		Console:              true,
		DeviceScaleFactor:    1,
		Display:              true,
		Headless:             true,
		Interval:             5 * time.Second,
		KeyScrollPixels:      240,
		Locale:               os.Getenv("TERM_BROWSER_LOCALE"),
		NavigationTimeout:    durationFromEnv("TERM_BROWSER_NAVIGATION_TIMEOUT", 10*time.Second),
		ProfileDir:           firstNonEmpty(os.Getenv("TERM_BROWSER_PROFILE_DIR"), "~/.local/share/term-browser/profiles/default"),
		Renderer:             "auto",
		ReservedRows:         2,
		Session:              defaultSession(),
		Timezone:             os.Getenv("TERM_BROWSER_TIMEZONE"),
		WheelScrollPixels:    100,
	}
}

func ParseArgs(argv []string) (Options, error) {
	options := DefaultOptions()
	for index := 0; index < len(argv); {
		arg := argv[index]
		switch arg {
		case "-h", "--help":
			options.Help = true
			index++
		case "--interval":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			seconds, err := strconv.ParseFloat(value, 64)
			if err != nil || seconds <= 0 {
				return options, fmt.Errorf("%s must be a positive number", arg)
			}
			options.Interval = time.Duration(seconds * float64(time.Second))
			index = next
		case "--frames":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			count, err := parseNonNegativeInt(value, arg)
			if err != nil {
				return options, err
			}
			options.Frames = count
			index = next
		case "--once":
			options.Frames = 1
			index++
		case "--cols":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.Cols, err = parsePositiveInt(value, arg)
			if err != nil {
				return options, err
			}
			index = next
		case "--rows":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.Rows, err = parsePositiveInt(value, arg)
			if err != nil {
				return options, err
			}
			index = next
		case "--cell":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.Cell, err = parseCell(value)
			if err != nil {
				return options, err
			}
			index = next
		case "--device-scale-factor", "--dpr":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.DeviceScaleFactor, err = parsePositiveFloat(value, arg)
			if err != nil {
				return options, err
			}
			index = next
		case "--profile-dir":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.ProfileDir = value
			index = next
		case "--browser-path":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.BrowserPath = value
			index = next
		case "--cdp-url":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.CDPURL = strings.TrimSpace(value)
			index = next
		case "--cdp-port":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.CDPPort, err = parsePositiveInt(value, arg)
			if err != nil {
				return options, err
			}
			index = next
		case "--browser-launch-options", "--chromium-launch-options":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			if err := json.Unmarshal([]byte(value), &options.BrowserLaunchOptions); err != nil {
				return options, fmt.Errorf("%s must be a JSON object: %w", arg, err)
			}
			if options.BrowserLaunchOptions == nil {
				return options, fmt.Errorf("%s must be a JSON object", arg)
			}
			index = next
		case "--browser-channel", "--playwright-package":
			return options, fmt.Errorf("%s is Playwright-specific and is not supported; use --browser-path", arg)
		case "--headful":
			options.Headless = false
			index++
		case "--locale":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.Locale = value
			index = next
		case "--timezone":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.Timezone = value
			index = next
		case "--navigation-timeout":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			ms, err := parsePositiveInt(value, arg)
			if err != nil {
				return options, err
			}
			options.NavigationTimeout = time.Duration(ms) * time.Millisecond
			index = next
		case "--reserved-rows":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.ReservedRows, err = parseNonNegativeInt(value, arg)
			if err != nil {
				return options, err
			}
			index = next
		case "--wheel-scroll":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.WheelScrollPixels, err = parsePositiveInt(value, arg)
			if err != nil {
				return options, err
			}
			index = next
		case "--key-scroll":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.KeyScrollPixels, err = parsePositiveInt(value, arg)
			if err != nil {
				return options, err
			}
			index = next
		case "--renderer", "-r":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.Renderer = strings.ToLower(value)
			index = next
		case "--session", "-s":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.Session = strings.TrimSpace(value)
			index = next
		case "--alt-screen":
			options.AltScreen = "true"
			index++
		case "--no-alt-screen":
			options.AltScreen = "false"
			index++
		case "--clear-each-frame":
			options.ClearEachFrame = true
			index++
		case "--no-console":
			options.Console = false
			index++
		case "--no-display":
			options.Display = false
			index++
		default:
			if strings.HasPrefix(arg, "-") {
				return options, fmt.Errorf("unknown option: %s", arg)
			}
			if options.Target != "" {
				return options, fmt.Errorf("unexpected argument: %s", arg)
			}
			options.Target = arg
			index++
		}
	}
	if options.Target == "" && !options.Help {
		options.Target = "about:blank"
	}
	if options.CDPURL != "" && options.CDPPort > 0 {
		return options, fmt.Errorf("--cdp-url and --cdp-port cannot be used together")
	}
	return options, nil
}

func (o Options) CDPEndpoint() string {
	if o.CDPURL != "" {
		return o.CDPURL
	}
	if o.CDPPort > 0 {
		return fmt.Sprintf("http://127.0.0.1:%d/", o.CDPPort)
	}
	return ""
}

func Usage() string {
	return `Usage:
  term-browser <url-or-html-file> [options]
  term-browser open [--session <name>] <url>
  term-browser cdp-url [--session <name>]
  term-browser cdp-port [--session <name>]

Options:
  --interval <seconds>       Refresh interval. Default: 5.
  --frames <count>           Number of frames to render. Default: 0 (forever).
  --once                     Render one frame and exit.
  --cols <count>             Override terminal columns.
  --rows <count>             Override terminal rows.
  --cell <width>x<height>    Terminal cell size in CSS pixels. Default: auto.
  --device-scale-factor <n>  Chromium device scale factor. Default: 1.
  --profile-dir <path>       Persistent browser profile directory.
  --browser-path <path>      Use an explicit Chromium/Chrome executable.
  --cdp-url <url>            Connect to a running Chrome CDP endpoint.
  --cdp-port <port>          Connect to a running Chrome on 127.0.0.1:<port>.
  --browser-launch-options <json>
                             Extra Chromium launch options as JSON. "args" are appended.
  --headful                  Launch a visible browser window instead of headless mode.
  --locale <locale>          Browser locale.
  --timezone <id>            Browser time zone.
  --navigation-timeout <ms>  Navigation timeout. Default: 10000.
  --reserved-rows <count>    Rows kept for header/footer chrome. Default: 2.
  --wheel-scroll <pixels>    Pixels per terminal mouse wheel event. Default: 100.
  --key-scroll <pixels>      Pixels per j/k/h/l key scroll. Default: 240.
  --renderer <name>          auto, kitty, iterm2, block, braille, quadrant, or sixel.
  -s, --session <name>       Record CDP session metadata for external open commands. Default: default.
  --alt-screen / --no-alt-screen
  --clear-each-frame
  --no-console
  --no-display
  -h, --help

Keys:
  Header buttons toggle back/forward, mouse, address edit, and close; footer mode toggles normal/vim.
  Ctrl-c / Ctrl-d quit from any keyboard mode.
  Normal mode is the default: keys are sent to the page; Esc sends Escape and enters vim mode.
  Vim mode: i normal, m toggle virtual mouse, j/k/h/l scroll, o edit address, q quit.
  Virtual mouse can be shown in either normal or vim mode. First click moves it; repeat click in the same cell clicks.

AI-facing term-browser cmd, snapshot refs, and Playwright locator operations are not supported.
`
}

func readValue(argv []string, index int, name string) (string, int, error) {
	if index+1 >= len(argv) {
		return "", index, fmt.Errorf("%s needs a value", name)
	}
	return argv[index+1], index + 2, nil
}

func parsePositiveInt(value, name string) (int, error) {
	n, err := strconv.Atoi(value)
	if err != nil || n <= 0 {
		return 0, fmt.Errorf("%s must be a positive integer", name)
	}
	return n, nil
}

func parseNonNegativeInt(value, name string) (int, error) {
	n, err := strconv.Atoi(value)
	if err != nil || n < 0 {
		return 0, fmt.Errorf("%s must be a non-negative integer", name)
	}
	return n, nil
}

func parsePositiveFloat(value, name string) (float64, error) {
	n, err := strconv.ParseFloat(value, 64)
	if err != nil || n <= 0 {
		return 0, fmt.Errorf("%s must be a positive number", name)
	}
	return n, nil
}

func parseCell(value string) (CellOption, error) {
	if value == "auto" {
		return CellOption{Mode: "auto", Width: 10, Height: 20}, nil
	}
	parts := strings.Split(strings.ToLower(value), "x")
	if len(parts) != 2 {
		return CellOption{}, fmt.Errorf("--cell must be auto or <width>x<height>")
	}
	width, err := parsePositiveInt(parts[0], "--cell width")
	if err != nil {
		return CellOption{}, err
	}
	height, err := parsePositiveInt(parts[1], "--cell height")
	if err != nil {
		return CellOption{}, err
	}
	return CellOption{Mode: "fixed", Width: width, Height: height}, nil
}

func durationFromEnv(name string, fallback time.Duration) time.Duration {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		return fallback
	}
	ms, err := strconv.Atoi(value)
	if err != nil || ms <= 0 {
		return fallback
	}
	return time.Duration(ms) * time.Millisecond
}

func positiveIntFromEnv(name string, fallback int) int {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		return fallback
	}
	number, err := strconv.Atoi(value)
	if err != nil || number <= 0 {
		return fallback
	}
	return number
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}
