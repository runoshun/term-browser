package cli

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"term-browser/internal/gotermbrowser/browser"
)

func TestSessionRecordPathUsesXDGStateHome(t *testing.T) {
	stateHome := t.TempDir()
	t.Setenv("XDG_STATE_HOME", stateHome)
	path, err := sessionRecordPath("tb")
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(stateHome, "term-browser", "sessions", "tb.json")
	if path != want {
		t.Fatalf("sessionRecordPath() = %q, want %q", path, want)
	}
}

func TestSessionRecordRoundTrip(t *testing.T) {
	t.Setenv("XDG_STATE_HOME", t.TempDir())
	record := sessionRecord{
		Session:  "tb",
		PID:      os.Getpid(),
		CDPURL:   "http://127.0.0.1:9222/",
		TargetID: "target-1",
		PageURL:  "https://example.com",
	}
	if err := writeSessionRecord(record); err != nil {
		t.Fatal(err)
	}
	got, _, err := readSessionRecord("tb")
	if err != nil {
		t.Fatal(err)
	}
	if got.Version != 1 || got.Session != record.Session || got.PID != record.PID || got.CDPURL != record.CDPURL || got.TargetID != record.TargetID || got.PageURL != record.PageURL {
		t.Fatalf("unexpected session record: %+v", got)
	}
}

func TestValidateSessionNameRejectsPathSeparators(t *testing.T) {
	if err := validateSessionName("../tb"); err == nil {
		t.Fatal("expected invalid session name")
	}
}

func TestParseOpenCommandArgs(t *testing.T) {
	options, err := parseOpenCommandArgs([]string{"--session", "tb", "https://example.com"})
	if err != nil {
		t.Fatal(err)
	}
	if options.Session != "tb" || options.URL != "https://example.com" {
		t.Fatalf("unexpected open options: %+v", options)
	}
}

func TestParseOpenCommandArgsDefaultsSession(t *testing.T) {
	t.Setenv("TERM_BROWSER_SESSION", "")
	options, err := parseOpenCommandArgs([]string{"https://example.com"})
	if err != nil {
		t.Fatal(err)
	}
	if options.Session != defaultSessionName || options.URL != "https://example.com" {
		t.Fatalf("unexpected open options: %+v", options)
	}
}

func TestIsStaleSessionError(t *testing.T) {
	if !isStaleSessionError(fmt.Errorf("wrapped: %w", browser.ErrTargetNotFound)) {
		t.Fatal("expected target-not-found to be stale")
	}
	if isStaleSessionError(fmt.Errorf("CDP navigate failed: invalid URL")) {
		t.Fatal("expected navigation validation error to be non-stale")
	}
}
