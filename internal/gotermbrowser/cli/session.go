package cli

import (
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/runoshun/term-browser/internal/gotermbrowser/browser"
)

type sessionRecord struct {
	Version   int    `json:"version"`
	Session   string `json:"session"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
	PID       int    `json:"pid"`
	CDPURL    string `json:"cdpURL"`
	TargetID  string `json:"targetID"`
	PageURL   string `json:"pageURL"`
}

type openCommandOptions struct {
	Help    bool
	Session string
	URL     string
}

type sessionCommandOptions struct {
	Help    bool
	Session string
}

const defaultSessionName = "default"

func defaultSession() string {
	if value := strings.TrimSpace(os.Getenv("TERM_BROWSER_SESSION")); value != "" {
		return value
	}
	return defaultSessionName
}

func allocateCDPPort() (int, error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer listener.Close()
	address, ok := listener.Addr().(*net.TCPAddr)
	if !ok || address.Port <= 0 {
		return 0, fmt.Errorf("failed to allocate CDP port")
	}
	return address.Port, nil
}

func writeSessionRecord(record sessionRecord) error {
	path, err := sessionRecordPath(record.Session)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if record.CreatedAt == "" {
		record.CreatedAt = now
	}
	record.UpdatedAt = now
	record.Version = 1
	data, err := json.MarshalIndent(record, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	temp, err := os.CreateTemp(filepath.Dir(path), ".session-*.json")
	if err != nil {
		return err
	}
	tempName := temp.Name()
	defer os.Remove(tempName)
	if _, err := temp.Write(data); err != nil {
		_ = temp.Close()
		return err
	}
	if err := temp.Chmod(0600); err != nil {
		_ = temp.Close()
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	return os.Rename(tempName, path)
}

func readSessionRecord(session string) (sessionRecord, string, error) {
	path, err := sessionRecordPath(session)
	if err != nil {
		return sessionRecord{}, "", err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return sessionRecord{}, path, fmt.Errorf("session %q was not found", session)
		}
		return sessionRecord{}, path, err
	}
	var record sessionRecord
	if err := json.Unmarshal(data, &record); err != nil {
		return sessionRecord{}, path, fmt.Errorf("invalid session record %s: %w", path, err)
	}
	return record, path, nil
}

func removeSessionRecord(session string) {
	path, err := sessionRecordPath(session)
	if err == nil {
		_ = os.Remove(path)
	}
}

func sessionRecordPath(session string) (string, error) {
	if err := validateSessionName(session); err != nil {
		return "", err
	}
	return filepath.Join(sessionStateDir(), "sessions", session+".json"), nil
}

func sessionStateDir() string {
	if state := strings.TrimSpace(os.Getenv("XDG_STATE_HOME")); state != "" {
		return filepath.Join(state, "term-browser")
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		return filepath.Join(home, ".local", "state", "term-browser")
	}
	return filepath.Join(os.TempDir(), "term-browser-state")
}

func validateSessionName(session string) error {
	if session == "" {
		return fmt.Errorf("session name is required")
	}
	for _, r := range session {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-' || r == '.' {
			continue
		}
		return fmt.Errorf("invalid session name %q: use letters, digits, '.', '_' or '-'", session)
	}
	return nil
}

func processAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	process, err := os.FindProcess(pid)
	if err != nil {
		return false
	}
	if runtime.GOOS == "windows" {
		return true
	}
	return process.Signal(syscall.Signal(0)) == nil
}

func parseOpenCommandArgs(argv []string) (openCommandOptions, error) {
	options := openCommandOptions{Session: defaultSession()}
	for index := 0; index < len(argv); {
		arg := argv[index]
		switch arg {
		case "-h", "--help":
			options.Help = true
			index++
		case "--session", "-s":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.Session = strings.TrimSpace(value)
			index = next
		default:
			if strings.HasPrefix(arg, "-") {
				return options, fmt.Errorf("unknown option: %s", arg)
			}
			if options.URL != "" {
				return options, fmt.Errorf("unexpected argument: %s", arg)
			}
			options.URL = arg
			index++
		}
	}
	return options, nil
}

func parseSessionCommandArgs(argv []string) (sessionCommandOptions, error) {
	options := sessionCommandOptions{Session: defaultSession()}
	for index := 0; index < len(argv); {
		arg := argv[index]
		switch arg {
		case "-h", "--help":
			options.Help = true
			index++
		case "--session", "-s":
			value, next, err := readValue(argv, index, arg)
			if err != nil {
				return options, err
			}
			options.Session = strings.TrimSpace(value)
			index = next
		default:
			if strings.HasPrefix(arg, "-") {
				return options, fmt.Errorf("unknown option: %s", arg)
			}
			return options, fmt.Errorf("unexpected argument: %s", arg)
		}
	}
	return options, nil
}

func runOpenCommand(argv []string, stdout ioWriter) error {
	options, err := parseOpenCommandArgs(argv)
	if err != nil {
		return err
	}
	if options.Help {
		_, _ = fmt.Fprint(stdout, openCommandUsage())
		return nil
	}
	if err := validateSessionName(options.Session); err != nil {
		return err
	}
	if strings.TrimSpace(options.URL) == "" {
		return fmt.Errorf("URL is required")
	}
	record, path, err := readSessionRecord(options.Session)
	if err != nil {
		return err
	}
	if !processAlive(record.PID) {
		_ = os.Remove(path)
		return fmt.Errorf("session %q is stale", options.Session)
	}
	if err := browser.NavigateExistingTarget(record.CDPURL, record.TargetID, options.URL, 10*time.Second); err != nil {
		if isStaleSessionError(err) {
			_ = os.Remove(path)
		}
		return err
	}
	record.PageURL = options.URL
	if err := writeSessionRecord(record); err != nil {
		return err
	}
	_, _ = fmt.Fprintf(stdout, "opened %s\n", options.URL)
	return nil
}

func runCDPURLCommand(argv []string, stdout ioWriter) error {
	record, help, err := readLiveSessionCommandRecord(argv)
	if err != nil {
		return err
	}
	if help {
		_, _ = fmt.Fprint(stdout, cdpURLCommandUsage())
		return nil
	}
	_, _ = fmt.Fprintln(stdout, record.CDPURL)
	return nil
}

func runCDPPortCommand(argv []string, stdout ioWriter) error {
	record, help, err := readLiveSessionCommandRecord(argv)
	if err != nil {
		return err
	}
	if help {
		_, _ = fmt.Fprint(stdout, cdpPortCommandUsage())
		return nil
	}
	port, err := cdpPort(record.CDPURL)
	if err != nil {
		return err
	}
	_, _ = fmt.Fprintln(stdout, port)
	return nil
}

func readLiveSessionCommandRecord(argv []string) (*sessionRecord, bool, error) {
	options, err := parseSessionCommandArgs(argv)
	if err != nil {
		return nil, false, err
	}
	if options.Help {
		return nil, true, nil
	}
	if err := validateSessionName(options.Session); err != nil {
		return nil, false, err
	}
	record, path, err := readSessionRecord(options.Session)
	if err != nil {
		return nil, false, err
	}
	if !processAlive(record.PID) {
		_ = os.Remove(path)
		return nil, false, fmt.Errorf("session %q is stale", options.Session)
	}
	return &record, false, nil
}

func cdpPort(cdpURL string) (int, error) {
	parsed, err := url.Parse(cdpURL)
	if err != nil || parsed.Host == "" {
		return 0, fmt.Errorf("invalid CDP URL: %s", cdpURL)
	}
	portText := parsed.Port()
	if portText == "" {
		switch parsed.Scheme {
		case "http", "ws":
			return 80, nil
		case "https", "wss":
			return 443, nil
		default:
			return 0, fmt.Errorf("CDP URL does not include a port: %s", cdpURL)
		}
	}
	port, err := strconv.Atoi(portText)
	if err != nil || port <= 0 {
		return 0, fmt.Errorf("invalid CDP URL port: %s", cdpURL)
	}
	return port, nil
}

func isStaleSessionError(err error) bool {
	if errors.Is(err, browser.ErrTargetNotFound) {
		return true
	}
	message := err.Error()
	return strings.Contains(message, "CDP target list request failed") || strings.Contains(message, "CDP websocket dial failed")
}

type ioWriter interface {
	Write([]byte) (int, error)
}

func openCommandUsage() string {
	return `Usage:
  term-browser open [--session <name>] <url>

Options:
  -s, --session <name>       Running term-browser session name. Default: default.
  -h, --help                 Show this help.
`
}

func cdpURLCommandUsage() string {
	return `Usage:
  term-browser cdp-url [--session <name>]

Options:
  -s, --session <name>       Running term-browser session name. Default: default.
  -h, --help                 Show this help.
`
}

func cdpPortCommandUsage() string {
	return `Usage:
  term-browser cdp-port [--session <name>]

Options:
  -s, --session <name>       Running term-browser session name. Default: default.
  -h, --help                 Show this help.
`
}
