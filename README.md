# term-browser

Tiny terminal browser experiment. The CLI opens a page with Chromium through
chromedp/CDP, captures PNG screenshots, and renders them directly in the
terminal with kitty graphics, iTerm2 inline images, or ANSI text renderers.

## Requirements

- Go 1.24.13. Run `mise install` in this repository to install the configured
  Go toolchain.
- A Chromium or Chrome executable. The browser is discovered from
  `--browser-path`, `TERM_BROWSER_BROWSER_PATH`, `CHROME_PATH`,
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, common system paths, or a local
  Playwright browser cache.

## Build And Install

Install from source:

```bash
go install github.com/runoshun/term-browser/cmd/term-browser@latest
```

Build locally:

```bash
mise run build
mise run install
```

`mise run build` writes `dist/term-browser`.
`mise run install` copies that binary to `~/.local/bin/term-browser`.

You can also run without installing:

```bash
go run ./cmd/term-browser examples/demo.html --renderer block
```

## Usage

```bash
term-browser <url-or-html-file> [options]
term-browser open [--session <name>] <url>
term-browser cdp-url [--session <name>]
term-browser cdp-port [--session <name>]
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
- `--cdp-url http://127.0.0.1:9222` or `--cdp-port 9222`: connect to an
  already running Chrome with remote debugging enabled.
- `--browser-launch-options '{"args":["--disable-gpu"],"timeout":30000}'`:
  pass extra launch options to Chromium. `args` are appended.
- `--headful`: launch a visible browser window instead of headless mode. This
  requires a desktop/display environment.
- `--locale ja-JP --timezone Asia/Tokyo`: set browser locale and time zone.
- `--reserved-rows 2`: terminal rows kept for the header and footer.
- `--wheel-scroll 100`: CSS pixels per terminal mouse wheel event.
- `--key-scroll 240`: CSS pixels per `j` / `k` / `h` / `l` scroll.
- `--renderer auto|kitty|iterm2|block|quadrant|braille`: choose output
  renderer. `auto` detects kitty/ghostty, including the current tmux client
  when possible.
- `--session tb`: write CDP session metadata so another `term-browser` process
  can navigate the running tab. Defaults to `default`.
- `--alt-screen` / `--no-alt-screen`: control alternate-screen rendering.
- `--clear-each-frame`: clear the screen before every frame.
- `--no-console`: disable keyboard controls.
- `--no-display`: capture screenshots and print metadata only.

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
- Normal mode is the default: keys are sent to the page; `Esc` is sent to the
  page and enters vim mode.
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

## External Open

Start a session. If `--session` is omitted, the session name is `default`:

```bash
term-browser https://example.com
```

Then navigate that running tab from another terminal:

```bash
term-browser open https://openai.com
```

Print the running session's CDP endpoint for tools such as `playwright-cli`:

```bash
playwright-cli attach --cdp="$(term-browser cdp-url)"
```

If only the port is needed:

```bash
term-browser cdp-port
```

Session metadata is stored under `$XDG_STATE_HOME/term-browser/sessions`, or
`~/.local/state/term-browser/sessions` when `XDG_STATE_HOME` is unset. The
metadata stores the process id, CDP endpoint, and target id; `open` attaches to
that target over CDP and sends `Page.navigate`. If the recorded process is gone,
the stale session file is removed.

## Renderer Support

| Renderer   | Status        | Notes                                      |
| ---------- | ------------- | ------------------------------------------ |
| `kitty`    | Supported     | Emits kitty graphics protocol PNG chunks. |
| `iterm2`   | Supported     | Emits iTerm2 inline image escape output.  |
| `block`    | Supported     | ANSI truecolor half-block output.         |
| `quadrant` | Supported     | ANSI quadrant-character output.           |
| `braille`  | Supported     | ANSI braille-character output.            |
| `sixel`    | Not supported | Fails early with an explicit error.       |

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
term-browser examples/demo.html --once --renderer kitty > .term-browser/kitty.out
term-browser examples/demo.html --once --renderer iterm2 > .term-browser/iterm2.out
term-browser examples/demo.html --once --renderer block --cols 40 --rows 12 > .term-browser/block.out
```

## Smoke Test

```bash
go fmt ./...
go vet ./...
go test ./...
mise run build
go run ./cmd/term-browser --help
go run ./cmd/term-browser examples/demo.html --once --no-display
go run ./cmd/term-browser examples/demo.html --frames 2 --interval 1 --no-display
```

In restricted sandboxes, Chromium may need to run outside the sandbox because
browser subprocesses can require syscalls or runtime directories that the
sandbox blocks.

## Release

Tagged releases are built by GoReleaser. Create a tag such as `v0.1.0` and push
it to publish Linux and macOS archives through GitHub Releases.

```bash
git tag v0.1.0
git push origin v0.1.0
```

## License

Apache License 2.0. See [LICENSE](LICENSE).
