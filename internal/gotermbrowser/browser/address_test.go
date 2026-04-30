package browser

import (
	"os"
	"path/filepath"
	"testing"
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

func TestChromeLaunchErrorMentionsProfileLock(t *testing.T) {
	message := chromeLaunchError(fakeError("Failed to create ProcessSingleton for SingletonLock"))
	if message == "" || message == "Failed to create ProcessSingleton for SingletonLock" {
		t.Fatalf("expected enriched profile lock error, got %q", message)
	}
}

type fakeError string

func (f fakeError) Error() string {
	return string(f)
}
