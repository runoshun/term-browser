package browser

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func FindChrome(explicit string) (string, error) {
	for _, candidate := range []string{
		explicit,
		os.Getenv("TERM_BROWSER_BROWSER_PATH"),
		os.Getenv("CHROME_PATH"),
		os.Getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"),
	} {
		if candidate != "" && isExecutable(candidate) {
			return expandUser(candidate), nil
		}
	}
	for _, candidate := range playwrightCacheCandidates() {
		if isExecutable(candidate) {
			return candidate, nil
		}
	}
	for _, command := range []string{"google-chrome", "chrome", "chromium-browser", "chromium"} {
		path, err := exec.LookPath(command)
		if err == nil && isExecutable(path) {
			return path, nil
		}
	}
	return "", fmt.Errorf("no Chromium/Chrome executable found; set --browser-path, TERM_BROWSER_BROWSER_PATH, CHROME_PATH, or PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH")
}

func isExecutable(path string) bool {
	if path == "" {
		return false
	}
	info, err := os.Stat(expandUser(path))
	if err != nil || info.IsDir() {
		return false
	}
	return info.Mode()&0111 != 0
}

func expandUser(path string) string {
	if path == "~" {
		if home, err := os.UserHomeDir(); err == nil {
			return home
		}
	}
	if strings.HasPrefix(path, "~/") {
		if home, err := os.UserHomeDir(); err == nil {
			return filepath.Join(home, path[2:])
		}
	}
	return path
}

func playwrightCacheCandidates() []string {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}
	roots := []string{
		filepath.Join(home, ".cache", "ms-playwright"),
		filepath.Join(home, "Library", "Caches", "ms-playwright"),
		filepath.Join(home, "AppData", "Local", "ms-playwright"),
	}
	var candidates []string
	for _, root := range roots {
		entries, err := os.ReadDir(root)
		if err != nil {
			continue
		}
		for index := len(entries) - 1; index >= 0; index-- {
			entry := entries[index]
			if !entry.IsDir() || !strings.HasPrefix(entry.Name(), "chrom") {
				continue
			}
			base := filepath.Join(root, entry.Name())
			candidates = append(candidates,
				filepath.Join(base, "chrome-linux", "chrome"),
				filepath.Join(base, "chrome-linux64", "chrome"),
				filepath.Join(base, "chrome-linux", "headless_shell"),
				filepath.Join(base, "chromium-1148", "chrome-linux", "chrome"),
				filepath.Join(base, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
				filepath.Join(base, "chrome-win", "chrome.exe"),
			)
		}
	}
	return candidates
}
