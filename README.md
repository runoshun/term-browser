# term-browser

Tiny terminal browser experiment. The CLI opens a page with Playwright, captures
PNG screenshots, and renders them directly in the terminal with kitty graphics,
iTerm2 inline images, or ANSI truecolor block output.

The TypeScript CLI remains the main implementation. An experimental Go TUI
binary, `go-term-browser`, is available under `cmd/go-term-browser` for testing
the terminal browser runtime without the AI-facing command API.

```bash
npm install
bin/term-browser install
bin/term-browser examples/demo.html --renderer block
```

## Requirements

- Node.js 20 or newer.
- Go 1.24 or newer for the experimental `go-term-browser` binary.
- A Chromium or Chrome executable. By default the CLI uses Playwright's
  `chrome` channel. Run `bin/term-browser install` to install Chrome through
  Playwright, or use `--browser-path`, `TERM_BROWSER_BROWSER_PATH`,
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, or `CHROME_PATH` to point at a
  specific executable instead.

The runtime uses direct `playwright-core` for fast screenshots. It exposes a
small browser-control command subset through external `term-browser cmd`
control. The CLI does not call `timg`.

## TypeScript CLI

```bash
bin/term-browser <url-or-html-file> [options]
bin/term-browser install [browser...] [options]
```

Useful flags:

- `--interval 5`: seconds between refreshes.
- `--once`: render one frame and exit.
- `--frames 3`: render a fixed number of frames.
- `--cols 100 --rows 30`: override terminal size detection.
- `--cell auto`: query the terminal text area size and derive CSS pixels per
  terminal cell, falling back to 10x20 if the terminal does not answer. Use
  `--cell 10x20` to force a value.
- `--device-scale-factor 2`: render the page with a higher Chromium device
  scale factor for sharper screenshots on HiDPI terminals.
- `--profile-dir ~/.local/share/term-browser/profiles/default`: use a
  persistent browser profile for cookies, local storage, and login state across
  launches. This is the default.
- `--browser-path /path/to/chrome`: use an explicit Chromium/Chrome executable.
- `--browser-channel chrome`: use an installed Playwright browser channel
  instead of the auto-detected executable. This defaults to `chrome`; an
  explicit `--browser-path` disables the default channel.
- `--playwright-package ./custom-playwright.mjs`: load Chromium from another
  Playwright-compatible package or module path. The module must export
  `chromium`.
- `--browser-launch-options '{"args":["--disable-gpu"],"timeout":30000}'`:
  pass extra options to Chromium launch. `args` are appended to the built-in
  Chromium args.
- `--headful`: launch a visible browser window instead of headless mode. This
  requires a desktop/display environment.
- `--locale ja-JP --timezone Asia/Tokyo`: set browser locale and time zone.
  By default, term-browser uses the system values detected by Node.js.
- `--reserved-rows 2`: terminal rows kept for the header and footer.
- `--wheel-scroll 100`: CSS pixels per terminal mouse wheel event.
- `--key-scroll 240`: CSS pixels per `j` / `k` / `h` / `l` scroll.
- `--renderer auto|kitty|iterm2|block|sixel`: choose output renderer. `auto`
  detects kitty/ghostty, including the current tmux client when possible.
  `sixel` is intentionally unsupported and returns a clear error.
- `--session tb`: session name for external `term-browser cmd` control.
- `--control-socket /tmp/tb.sock`: override the Unix domain socket used by
  external `term-browser cmd` control.
- `--alt-screen` / `--no-alt-screen`: control alternate-screen rendering.
- `--clear-each-frame`: clear the screen before every frame.
- `--no-console`: disable keyboard controls.
- `--no-display`: capture screenshots and print metadata only.

## Experimental Go TUI

`go-term-browser` is a separate Go port of the interactive terminal browser. It
uses Chromium through chromedp/CDP and focuses on human TUI operation: opening
pages, screenshots, terminal resizing, coordinate clicks, scrolling, key/text
input, back/forward/reload, zoom, and address editing.

```bash
go run ./cmd/go-term-browser --help
go run ./cmd/go-term-browser examples/demo.html --once --no-display
go run ./cmd/go-term-browser examples/demo.html --once --renderer block --cols 40 --rows 12 --no-console
go run ./cmd/go-term-browser https://example.com --once --no-display
google-chrome --remote-debugging-port=9222 --user-data-dir=/tmp/term-browser-cdp
go run ./cmd/go-term-browser https://example.com --cdp-port 9222
```

Supported Go renderers are `auto`, `kitty`, `iterm2`, `block`, `quadrant`, and
`braille`. `sixel` is intentionally unsupported. Go options mirror the TUI
subset of the TypeScript CLI, including `--interval`, `--frames`, `--once`,
`--cols`, `--rows`, `--cell`, `--device-scale-factor`, `--profile-dir`,
`--browser-path`, `--cdp-url`, `--cdp-port`, `--browser-launch-options`,
`--headful`, `--locale`, `--timezone`, `--navigation-timeout`,
`--reserved-rows`, `--wheel-scroll`, `--key-scroll`, `--renderer`,
`--alt-screen`, `--no-alt-screen`, `--clear-each-frame`, `--no-console`, and
`--no-display`.

`--cdp-port` / `--cdp-url` connect to an already running Chrome with remote
debugging enabled and operate a new tab in that browser session.

Playwright-specific install and AI control features stay in the TypeScript
version. `term-browser cmd`, snapshot refs such as `e5`, and Playwright locator
operations like ref-based `click`, `fill`, `eval`, `check`, and `select` are not
part of `go-term-browser`.

## Browser Install

Install Google Chrome stable through Playwright:

```bash
bin/term-browser install
```

This is equivalent to `bin/term-browser install chrome`. Useful options:

- `--dry-run`: print what would be installed.
- `--with-deps`: install browser system dependencies.
- `--force`: reinstall even if the browser is already installed.
- `--list`: show browsers known to this Playwright installation.

## Keyboard And Mouse Console

When stdin/stdout are attached to a terminal, the display loop accepts a small
keyboard and mouse console:

- `Ctrl-c` / `Ctrl-d`: quit from any keyboard mode.
- `q`: quit in vim mode.
- Header `<` / `>`: go back/forward.
- Header `○` / `◉`: toggle the virtual mouse overlay.
- Header `x`: quit.
- Footer mode label: toggle normal/vim keyboard navigation mode.
- Header address bar: click to edit the current address.
- Header near the right edge: loading spinner when the page is still loading.
- Left click in the page: click the page at the terminal cell position.
- Mouse wheel: scroll down/up.
- `o`: edit the header address bar.
- Normal mode is the default: keys are sent to the page; `Esc` is sent to the page and enters vim mode.
- `i`: switch from vim mode back to normal mode.
- `m`: toggle the virtual mouse overlay. Mouse visibility is independent from
  normal/vim mode and can be combined with either mode.
- `j` / `k` / `h` / `l`: scroll down/up/left/right in vim mode.
- `g` / `G`: scroll to top/bottom.
- `Ctrl-f` / `Ctrl-b`: scroll down/up by half a screen.
- `<` / `>`: go back/forward.
- `+` / `-` / `0`: zoom in/out/reset.
- `Enter` / `Space` / `Esc` / `Backspace` / `Delete`: pass the key through to
  the page.
- `r`: redraw now.
- `R`: reload the page.
- `?`: show the key summary.

Local HTML files are served through a temporary `127.0.0.1` HTTP server instead
of `file://`, so local smoke tests and browser navigation use the same path.

## AI Operation

The fast path is to start term-browser with a session name, then operate it from
another process with `term-browser cmd`. This is the intended interface for an
AI agent:

```bash
bin/term-browser https://example.com --session tb
bin/term-browser cmd --session tb snapshot --boxes
bin/term-browser cmd --session tb click e5
bin/term-browser cmd --session tb fill e8 "search text" --submit
bin/term-browser cmd --session tb eval "el => el.textContent" e5
bin/term-browser cmd --session tb --json eval "() => location.href"
bin/term-browser cmd --session tb quit
```

External control commands:

```text
open/goto <url-or-file>
snapshot [target] [--depth N] [--boxes]
click <target|x,y|x y> [button]
dblclick <target|x,y|x y> [button]
hover <target|x,y|x y>
fill <target> <text> [--submit]
type <text>
press <key>
check/uncheck <target>
select <target> <value>
eval <expression-or-function> [target]
run-code <async page => ...>
scroll <pixels> / mousewheel <dx> <dy>
reload / back / forward / zoom / reset-zoom / quit
```

`snapshot` returns refs such as `e5` that can be reused by `click`, `fill`,
`hover`, `eval`, and related commands. `run-code` executes a function with the
Playwright `page` object as its argument.

By default the control socket is derived from the session name under the user's
runtime/tmp directory. Use `--control-socket` on both the browser process and
`cmd` process if a fixed path is needed.

## Renderer Support

| Renderer | Status        | Notes                                                            |
| -------- | ------------- | ---------------------------------------------------------------- |
| `kitty`  | Supported     | Emits kitty graphics protocol PNG chunks.                        |
| `iterm2` | Supported     | Emits iTerm2 inline image escape output.                         |
| `block`  | Supported     | Decodes PNG with pure JS and renders ANSI truecolor half blocks. |
| `sixel`  | Not supported | Fails early with an explicit unsupported-renderer error.         |

When running inside tmux, `auto` checks the current tmux client's outer terminal
name, so kitty and ghostty should select the kitty renderer automatically in
normal sessions. tmux still needs passthrough enabled:

```tmux
set -g allow-passthrough on
```

For tmux TTY rendering, the kitty renderer uses Unicode placeholders so the
image is anchored to the tmux pane instead of the outer terminal cursor. This
requires kitty 0.28.0 or newer.

If tmux cannot report the outer terminal, use `--renderer kitty` explicitly.

Renderer output can be captured without a TTY:

```bash
bin/term-browser examples/demo.html --once --renderer kitty > .term-browser/kitty.out
bin/term-browser examples/demo.html --once --renderer iterm2 > .term-browser/iterm2.out
bin/term-browser examples/demo.html --once --renderer block --cols 40 --rows 12 > .term-browser/block.out
```

## Smoke Test

```bash
go fmt ./...
go vet ./...
go test ./...
go run ./cmd/go-term-browser --help
go run ./cmd/go-term-browser examples/demo.html --once --no-display
go run ./cmd/go-term-browser examples/demo.html --frames 2 --interval 1 --no-display
npm run typecheck
npm run build
npm test
bin/term-browser --help
bin/term-browser examples/demo.html --once --no-display
bin/term-browser examples/demo.html --frames 2 --interval 1 --no-display
bin/term-browser examples/demo.html --once --renderer block --cols 40 --rows 12 > .term-browser/block.out
```

In restricted sandboxes, Chromium may need to run outside the sandbox because
browser subprocesses can require syscalls or runtime directories that the
sandbox blocks.
