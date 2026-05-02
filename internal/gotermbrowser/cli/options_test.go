package cli

import (
	"bytes"
	"testing"
)

func TestParseArgsSmoke(t *testing.T) {
	options, err := ParseArgs([]string{
		"examples/demo.html",
		"--frames", "1",
		"--no-display",
		"--cols", "80",
		"--rows", "24",
		"--renderer", "braille",
		"--profile-dir", ".term-browser/profile",
		"--dpr", "2",
	})
	if err != nil {
		t.Fatal(err)
	}
	if options.Target != "examples/demo.html" || options.Frames != 1 || options.Display {
		t.Fatalf("unexpected core options: %+v", options)
	}
	if options.Cols != 80 || options.Rows != 24 || options.Renderer != "braille" {
		t.Fatalf("unexpected display options: %+v", options)
	}
	if options.ProfileDir != ".term-browser/profile" || options.DeviceScaleFactor != 2 {
		t.Fatalf("unexpected browser settings: %+v", options)
	}
}

func TestDefaultProfileDir(t *testing.T) {
	options := DefaultOptions()
	if options.ProfileDir != "~/.local/share/term-browser/profiles/default" {
		t.Fatalf("unexpected default profile dir: %s", options.ProfileDir)
	}
}

func TestShouldUseInteractiveRespectsFrameBound(t *testing.T) {
	options := DefaultOptions()
	if !shouldUseInteractive(options, true) {
		t.Fatal("expected default terminal run to be interactive")
	}
	options.Frames = 1
	if shouldUseInteractive(options, true) {
		t.Fatal("expected --frames runs to exit instead of waiting for input")
	}
	options.Frames = 0
	options.Display = false
	if shouldUseInteractive(options, true) {
		t.Fatal("expected --no-display to stay non-interactive")
	}
}

func TestShouldUseInteractiveRequiresTerminal(t *testing.T) {
	options := DefaultOptions()
	if shouldUseInteractive(options, false) {
		t.Fatal("expected non-terminal runs to be non-interactive")
	}
}

func TestWriteDisplayUsesCRLFWhenInteractive(t *testing.T) {
	var output bytes.Buffer
	application := app{interactive: true, stdout: &output}
	application.writeDisplay("a\nb\n")
	if output.String() != "a\r\nb\r\n" {
		t.Fatalf("unexpected raw-mode output %q", output.String())
	}
}

func TestWriteDisplayFinalLineDoesNotScrollInteractiveScreen(t *testing.T) {
	var output bytes.Buffer
	application := app{interactive: true, stdout: &output}
	application.writeDisplayFinalLine("footer")
	if output.String() != "footer" {
		t.Fatalf("unexpected final line output %q", output.String())
	}
}

func TestParseArgsRejectsUnknownOptions(t *testing.T) {
	_, err := ParseArgs([]string{"https://example.com", "--browser-channel", "chrome"})
	if err == nil {
		t.Fatal("expected unknown option to be rejected")
	}
}

func TestParseArgsSupportsCDPPort(t *testing.T) {
	t.Setenv("TERM_BROWSER_CDP_URL", "")
	t.Setenv("TERM_BROWSER_CDP_PORT", "")
	options, err := ParseArgs([]string{"https://example.com", "--cdp-port", "9222"})
	if err != nil {
		t.Fatal(err)
	}
	if options.CDPEndpoint() != "http://127.0.0.1:9222/" {
		t.Fatalf("unexpected CDP endpoint: %s", options.CDPEndpoint())
	}
}

func TestParseArgsSupportsSession(t *testing.T) {
	options, err := ParseArgs([]string{"https://example.com", "--session", "tb"})
	if err != nil {
		t.Fatal(err)
	}
	if options.Session != "tb" {
		t.Fatalf("unexpected session: %q", options.Session)
	}
}

func TestParseArgsDefaultsSession(t *testing.T) {
	t.Setenv("TERM_BROWSER_SESSION", "")
	options, err := ParseArgs([]string{"https://example.com"})
	if err != nil {
		t.Fatal(err)
	}
	if options.Session != defaultSessionName {
		t.Fatalf("unexpected default session: %q", options.Session)
	}
}

func TestParseArgsSupportsCDPURL(t *testing.T) {
	t.Setenv("TERM_BROWSER_CDP_URL", "")
	t.Setenv("TERM_BROWSER_CDP_PORT", "")
	options, err := ParseArgs([]string{"--cdp-url", "ws://127.0.0.1:9222/devtools/browser/abc"})
	if err != nil {
		t.Fatal(err)
	}
	if options.CDPEndpoint() != "ws://127.0.0.1:9222/devtools/browser/abc" {
		t.Fatalf("unexpected CDP endpoint: %s", options.CDPEndpoint())
	}
}

func TestParseArgsSupportsBrowserLaunchOptions(t *testing.T) {
	options, err := ParseArgs([]string{"https://example.com", "--browser-launch-options", `{"args":["--lang=ja-JP","--disable-gpu"]}`})
	if err != nil {
		t.Fatal(err)
	}
	args, ok := options.BrowserLaunchOptions["args"].([]any)
	if !ok || len(args) != 2 {
		t.Fatalf("unexpected browser launch options: %+v", options.BrowserLaunchOptions)
	}
}

func TestParseArgsRejectsMultipleCDPEndpoints(t *testing.T) {
	t.Setenv("TERM_BROWSER_CDP_URL", "")
	t.Setenv("TERM_BROWSER_CDP_PORT", "")
	_, err := ParseArgs([]string{"--cdp-url", "http://127.0.0.1:9222/", "--cdp-port", "9223"})
	if err == nil {
		t.Fatal("expected conflicting CDP endpoint options to be rejected")
	}
}
