package browser

import (
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/chromedp/chromedp/kb"
)

func TestIsLocalFile(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "demo.html")
	if err := os.WriteFile(file, []byte("<h1>demo</h1>"), 0o600); err != nil {
		t.Fatal(err)
	}
	if !isLocalFile(file, dir) {
		t.Fatal("expected absolute local file to be detected")
	}
	if !isLocalFile("demo.html", dir) {
		t.Fatal("expected relative local file to be detected")
	}
}

func TestResolveAddressSearchAndScheme(t *testing.T) {
	resolved, err := ResolveAddress("hello world", ".")
	if err != nil {
		t.Fatal(err)
	}
	if resolved.URL != "https://www.google.com/search?q=hello+world" {
		t.Fatalf("unexpected search URL: %s", resolved.URL)
	}
	resolved, err = ResolveAddress("https://example.com", ".")
	if err != nil {
		t.Fatal(err)
	}
	if resolved.URL != "https://example.com" {
		t.Fatalf("unexpected scheme URL: %s", resolved.URL)
	}
}

func TestResolveAddressLocalFileUsesFileURL(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "demo page.html")
	if err := os.WriteFile(file, []byte("<h1>demo</h1>"), 0o600); err != nil {
		t.Fatal(err)
	}
	resolved, err := ResolveAddress("demo page.html", dir)
	if err != nil {
		t.Fatal(err)
	}
	want := (&url.URL{Scheme: "file", Path: file}).String()
	if resolved.URL != want {
		t.Fatalf("unexpected local file URL: got %q, want %q", resolved.URL, want)
	}
}

func TestChromeLaunchErrorMentionsProfileLock(t *testing.T) {
	message := chromeLaunchError(fakeError("Failed to create ProcessSingleton for SingletonLock"))
	if message == "" || message == "Failed to create ProcessSingleton for SingletonLock" {
		t.Fatalf("expected enriched profile lock error, got %q", message)
	}
}

func TestNormalizeKeyUsesChromedpSpecialKeyConstants(t *testing.T) {
	cases := map[string]string{
		"ArrowDown":  kb.ArrowDown,
		"ArrowLeft":  kb.ArrowLeft,
		"ArrowRight": kb.ArrowRight,
		"ArrowUp":    kb.ArrowUp,
		"Backspace":  kb.Backspace,
		"Delete":     kb.Delete,
		"End":        kb.End,
		"Enter":      kb.Enter,
		"Escape":     kb.Escape,
		"Home":       kb.Home,
		"PageDown":   kb.PageDown,
		"PageUp":     kb.PageUp,
		"Space":      " ",
		"Tab":        kb.Tab,
	}
	for input, want := range cases {
		t.Run(input, func(t *testing.T) {
			if got := normalizeKey(input); got != want {
				t.Fatalf("normalizeKey(%q) = %q, want %q", input, got, want)
			}
		})
	}
}

func TestVirtualMouseOverlayScriptContainsCoordinates(t *testing.T) {
	script := virtualMouseOverlayScript(12, 34)
	if !strings.Contains(script, `left: "12px"`) || !strings.Contains(script, `top: "34px"`) {
		t.Fatalf("expected virtual mouse coordinates in script, got %q", script)
	}
	if !strings.Contains(script, `pointerEvents: "none"`) {
		t.Fatalf("expected pointer-events none in script, got %q", script)
	}
}

func TestBestEffortWaitScriptsHaveTimeoutFallbacks(t *testing.T) {
	render := waitForRenderReadyScript()
	if !strings.Contains(render, "setTimeout") || !strings.Contains(render, "requestAnimationFrame") {
		t.Fatalf("expected render wait script to include timeout and frame wait, got %q", render)
	}
	scroll := waitForScrollStableScript()
	if !strings.Contains(scroll, "setTimeout") || !strings.Contains(scroll, "requestAnimationFrame(tick)") {
		t.Fatalf("expected scroll wait script to include timeout and frame loop, got %q", scroll)
	}
}

type fakeError string

func (f fakeError) Error() string {
	return string(f)
}
