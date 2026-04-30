package browser

import (
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

type ResolvedAddress struct {
	Server *LocalServer
	URL    string
}

func ResolveAddress(input, cwd string) (ResolvedAddress, error) {
	trimmed := strings.TrimSpace(input)
	if trimmed == "" {
		return ResolvedAddress{}, fmt.Errorf("address is empty")
	}
	if isLocalFile(trimmed, cwd) {
		path := trimmed
		if !filepath.IsAbs(path) {
			path = filepath.Join(cwd, path)
		}
		absolute, err := filepath.Abs(path)
		if err != nil {
			return ResolvedAddress{}, err
		}
		server, err := ServeLocalDirectory(filepath.Dir(absolute))
		if err != nil {
			return ResolvedAddress{}, err
		}
		return ResolvedAddress{
			Server: server,
			URL:    server.Origin + "/" + url.PathEscape(filepath.Base(absolute)),
		}, nil
	}
	if hasScheme(trimmed) {
		return ResolvedAddress{URL: trimmed}, nil
	}
	if strings.Contains(trimmed, " ") {
		return ResolvedAddress{URL: "https://www.google.com/search?q=" + url.QueryEscape(trimmed)}, nil
	}
	return ResolvedAddress{URL: "https://" + trimmed}, nil
}

func isLocalFile(input, cwd string) bool {
	candidates := []string{input}
	if !filepath.IsAbs(input) {
		candidates = append(candidates, filepath.Join(cwd, input))
	}
	for _, candidate := range candidates {
		info, err := os.Stat(candidate)
		if err == nil && !info.IsDir() {
			return true
		}
	}
	return false
}

func hasScheme(value string) bool {
	for i, r := range value {
		if r == ':' && i > 0 {
			return true
		}
		if !(r >= 'A' && r <= 'Z') && !(r >= 'a' && r <= 'z') && !(r >= '0' && r <= '9') && r != '+' && r != '-' && r != '.' {
			return false
		}
	}
	return false
}
