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

The runtime uses `playwright-core` directly. It does not call `playwright-cli`,
and it does not call `timg`.

## Usage

```bash
bin/term-browser <url-or-html-file> [options]
```

Useful flags:

- `--interval 5`: seconds between refreshes.
- `--once`: render one frame and exit.
- `--frames 3`: render a fixed number of frames.
- `--cols 100 --rows 30`: override terminal size detection.
- `--cell auto`: use the default 10x20 CSS pixels per terminal cell. Use
  `--cell 10x20` to force a value.
- `--renderer auto|kitty|iterm2|block|sixel`: choose output renderer. `sixel`
  is intentionally unsupported and returns a clear error.
- `--alt-screen` / `--no-alt-screen`: control alternate-screen rendering.
- `--clear-each-frame`: clear the screen before every frame.
- `--no-console`: disable keyboard controls.
- `--no-display`: capture screenshots and print metadata only.

## Keyboard Console

When stdin/stdout are attached to a terminal, the display loop accepts a small
keyboard console:

- `q`: quit.
- `o`: open an address prompt.
- `:`: open the command prompt.
- `j` / `k`: scroll down/up.
- `b` / `f`: go back/forward.
- `r`: redraw now.
- `R`: reload the page.
- `?`: show the key summary.

Command prompt examples:

```text
:open https://example.com
:scroll 900
:reload
:back
:forward
:js document.title
:quit
```

Local HTML files are served through a temporary `127.0.0.1` HTTP server instead
of `file://`, so local smoke tests and browser navigation use the same path.

## Renderer Support

| Renderer | Status | Notes |
| --- | --- | --- |
| `kitty` | Supported | Emits kitty graphics protocol PNG chunks. |
| `iterm2` | Supported | Emits iTerm2 inline image escape output. |
| `block` | Supported | Decodes PNG with pure JS and renders ANSI truecolor half blocks. |
| `sixel` | Not supported | Fails early with an explicit unsupported-renderer error. |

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
