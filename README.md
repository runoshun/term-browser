# term-browser

Tiny terminal browser experiment. The CLI opens a page with Playwright, captures
PNG screenshots, and renders them directly in the terminal with kitty graphics,
iTerm2 inline images, or ANSI truecolor block output.

```bash
npm install
bin/term-browser examples/demo.html --renderer block
```

## Requirements

- Node.js 20 or newer.
- A Chromium or Chrome executable. The CLI first checks
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` and `CHROME_PATH`, then
  `~/.cache/ms-playwright`, then common system commands.

The default runtime uses direct `playwright-core` for faster screenshots. It
exposes a small `playwright-cli`-style command subset through external
`term-browser cmd` control and the interactive `:` prompt. Use
`--backend playwright-cli` only when a real named `playwright-cli` session is
needed. The CLI does not call `timg`.

## Usage

```bash
bin/term-browser <url-or-html-file> [options]
```

Useful flags:

- `--interval 5`: seconds between refreshes.
- `--once`: render one frame and exit.
- `--frames 3`: render a fixed number of frames.
- `--cols 100 --rows 30`: override terminal size detection.
- `--cell auto`: query the terminal text area size and derive CSS pixels per
  terminal cell, falling back to 10x20 if the terminal does not answer. Use
  `--cell 10x20` to force a value.
- `--reserved-rows 2`: terminal rows kept for the header and footer.
- `--wheel-scroll 100`: CSS pixels per terminal mouse wheel event.
- `--key-scroll 240`: CSS pixels per `j` / `k` / `h` / `l` scroll.
- `--renderer auto|kitty|iterm2|block|sixel`: choose output renderer. `auto`
  detects kitty/ghostty, including the current tmux client when possible.
  `sixel` is intentionally unsupported and returns a clear error.
- `--backend direct|playwright-cli`: use direct Node Playwright, or drive a
  named `playwright-cli` session.
- `--session tb`: session name for external `term-browser cmd` control. The
  `playwright-cli` backend uses the same name.
- `--control-socket /tmp/tb.sock`: override the Unix domain socket used by
  external `term-browser cmd` control.
- `--playwright-browser chromium`: browser passed to `playwright-cli open`.
- `--close-playwright-session`: close the shared `playwright-cli` session when
  term-browser exits. By default the session is left running for external tools.
- `--alt-screen` / `--no-alt-screen`: control alternate-screen rendering.
- `--clear-each-frame`: clear the screen before every frame.
- `--no-console`: disable keyboard controls.
- `--no-display`: capture screenshots and print metadata only.

## Keyboard And Mouse Console

When stdin/stdout are attached to a terminal, the display loop accepts a small
keyboard and mouse console:

- `q`: quit.
- Header `<` / `>`: go back/forward.
- Header address bar: click to edit the current address.
- Left click in the page: click the page at the terminal cell position.
- Mouse wheel: scroll down/up.
- `o`: edit the header address bar.
- `:`: open the command prompt.
- `i`: enter input mode. Text keys are sent to the page; `Esc` is sent to the
  page and returns to normal mode.
- `j` / `k` / `h` / `l`: scroll down/up/left/right.
- `g` / `G`: scroll to top/bottom.
- `Ctrl-f` / `Ctrl-b`: scroll down/up by half a screen.
- `Ctrl-o` / `Ctrl-l`: go back/forward.
- `Enter` / `Space` / `Esc` / `Backspace` / `Delete`: pass the key through to
  the page.
- `b` / `f`: go back/forward.
- `r`: redraw now.
- `R`: reload the page.
- `?`: show the key summary.

Command prompt examples:

```text
:open https://example.com
:snapshot --boxes
:click e5
:fill e8 "search text" --submit
:type "more text"
:press Enter
:scroll 900
:reload
:back
:forward
:eval "el => el.textContent" e5
:run-code async page => page.url()
:js document.title
:quit
```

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

The same commands are also available through the interactive `:` prompt. They
intentionally resemble common `playwright-cli` operations:

```text
:snapshot [target] [--depth N] [--boxes]
:click <target|x,y|x y> [button]
:dblclick <target> [button]
:hover <target>
:fill <target> <text> [--submit]
:type <text>
:press <key>
:check <target>
:uncheck <target>
:select <target> <value>
:eval <expression-or-function> [target]
:run-code <async page => ...>
```

`snapshot` returns refs such as `e5` that can be reused by `click`, `fill`,
`hover`, `eval`, and related commands. `run-code` executes a function with the
Playwright `page` object as its argument.

By default the control socket is derived from the session name under the user's
runtime/tmp directory. Use `--control-socket` on both the browser process and
`cmd` process if a fixed path is needed.

If an external process must operate the browser with the actual
`playwright-cli`, opt into the slower backend:

```bash
bin/term-browser https://example.com --backend playwright-cli --session tb
```

## Renderer Support

| Renderer | Status | Notes |
| --- | --- | --- |
| `kitty` | Supported | Emits kitty graphics protocol PNG chunks. |
| `iterm2` | Supported | Emits iTerm2 inline image escape output. |
| `block` | Supported | Decodes PNG with pure JS and renders ANSI truecolor half blocks. |
| `sixel` | Not supported | Fails early with an explicit unsupported-renderer error. |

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
npm test
bin/term-browser --help
bin/term-browser examples/demo.html --once --no-display
bin/term-browser examples/demo.html --frames 2 --interval 1 --no-display
bin/term-browser examples/demo.html --once --renderer block --cols 40 --rows 12 > .term-browser/block.out
```

In restricted sandboxes, Chromium may need to run outside the sandbox because
browser subprocesses can require syscalls or runtime directories that the
sandbox blocks.
