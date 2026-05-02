# Repository Guidelines

## Project Structure & Module Organization

This is a Go CLI project for a terminal browser backed by Chromium CDP.

- `cmd/term-browser/`: CLI entrypoint.
- `internal/gotermbrowser/browser/`: Chromium discovery, CDP runtime, navigation, screenshots, and local file URL handling.
- `internal/gotermbrowser/cli/`: argument parsing, command dispatch, sessions, and input handling.
- `internal/gotermbrowser/renderers/`: terminal renderers for kitty, iTerm2, and ANSI text modes.
- `internal/gotermbrowser/terminal/`: TTY raw mode, mouse tracking, layout, header/footer UI, and input parsing.
- `demo/`: README demo page and generated GIF assets.
- `.github/workflows/`: CI and release automation.

Tests live next to the code as `*_test.go` files.

## Build, Test, and Development Commands

- `go test ./...`: run all unit tests.
- `go vet ./...`: run Go static checks.
- `go build -o dist/term-browser ./cmd/term-browser`: build the CLI.
- `mise run build`: build using the repository task.
- `mise run install`: build and install to `~/.local/bin/term-browser`.
- `go run ./cmd/term-browser demo/demo-start.html --frames 1 --no-display`: smoke-test browser launch and capture.

Chromium smoke tests may need a separate `--profile-dir` if your default profile is already in use.

Tagged releases are built by GoReleaser through GitHub Actions; push a tag such as `v0.1.0` to publish archives.

## Coding Style & Naming Conventions

Use standard Go formatting with `gofmt`. Keep package names short and lowercase. Prefer small, focused helpers inside the package that owns the behavior. Public CLI flags should stay minimal; avoid adding a flag when `--browser-launch-options` or an existing session command covers the use case.

## Testing Guidelines

Use Go’s standard `testing` package. Name tests as `Test<Behavior>` and keep them close to the package being tested. Add tests for parser changes, session file behavior, renderer output, and terminal input edge cases. For TUI or Chromium behavior, prefer a focused manual smoke command after unit tests.

## Commit & Pull Request Guidelines

Recent commits use short imperative summaries, for example `Remove CDP port public API` and `Simplify public CLI options`. Keep commits scoped to one behavioral change. Pull requests should include a short description, notable CLI changes, test commands run, and any manual smoke-test notes. Include screenshots or terminal output only when visual rendering changed.

## Security & Configuration Tips

Session metadata is stored under `$XDG_STATE_HOME/term-browser/sessions` or `~/.local/state/term-browser/sessions`. Browser profiles can contain login state, so avoid committing profile directories or `.term-browser/` artifacts. CDP endpoints should remain bound to `127.0.0.1`.
