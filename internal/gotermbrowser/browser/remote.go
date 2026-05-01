package browser

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gobwas/ws"
	"github.com/gobwas/ws/wsutil"
)

var ErrTargetNotFound = errors.New("target not found")

type devtoolsTarget struct {
	ID                   string `json:"id"`
	Type                 string `json:"type"`
	URL                  string `json:"url"`
	WebSocketDebuggerURL string `json:"webSocketDebuggerUrl"`
}

type cdpCommand struct {
	ID     int            `json:"id"`
	Method string         `json:"method"`
	Params map[string]any `json:"params,omitempty"`
}

type cdpResponse struct {
	ID    int             `json:"id"`
	Error *cdpError       `json:"error,omitempty"`
	Raw   json.RawMessage `json:"result,omitempty"`
}

type cdpError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

func NavigateExistingTarget(cdpURL, targetID, address string, timeout time.Duration) error {
	cdpURL = strings.TrimSpace(cdpURL)
	targetID = strings.TrimSpace(targetID)
	address = strings.TrimSpace(address)
	if cdpURL == "" {
		return fmt.Errorf("session is missing CDP URL")
	}
	if targetID == "" {
		return fmt.Errorf("session is missing target ID")
	}
	if address == "" {
		return fmt.Errorf("URL is required")
	}
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	targetURL, err := targetWebSocketURL(ctx, cdpURL, targetID)
	if err != nil {
		return err
	}
	conn, _, _, err := ws.Dial(ctx, targetURL)
	if err != nil {
		return fmt.Errorf("CDP websocket dial failed: %w", err)
	}
	defer conn.Close()
	deadline, ok := ctx.Deadline()
	if ok {
		_ = conn.SetDeadline(deadline)
	}
	command := cdpCommand{
		ID:     1,
		Method: "Page.navigate",
		Params: map[string]any{"url": address},
	}
	data, err := json.Marshal(command)
	if err != nil {
		return err
	}
	if err := wsutil.WriteClientText(conn, data); err != nil {
		return fmt.Errorf("CDP navigate send failed: %w", err)
	}
	for {
		message, err := wsutil.ReadServerText(conn)
		if err != nil {
			return fmt.Errorf("CDP navigate response failed: %w", err)
		}
		var response cdpResponse
		if err := json.Unmarshal(message, &response); err != nil || response.ID != command.ID {
			continue
		}
		if response.Error != nil {
			return fmt.Errorf("CDP navigate failed: %s", response.Error.Message)
		}
		return nil
	}
}

func targetWebSocketURL(ctx context.Context, cdpURL, targetID string) (string, error) {
	listURL, err := devtoolsListURL(cdpURL)
	if err != nil {
		return "", err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, listURL, nil)
	if err != nil {
		return "", err
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return "", fmt.Errorf("CDP target list request failed: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return "", fmt.Errorf("CDP target list request failed: %s", response.Status)
	}
	var targets []devtoolsTarget
	if err := json.NewDecoder(response.Body).Decode(&targets); err != nil {
		return "", fmt.Errorf("CDP target list decode failed: %w", err)
	}
	for _, target := range targets {
		if target.ID == targetID {
			if target.WebSocketDebuggerURL == "" {
				return "", fmt.Errorf("target %s does not expose a websocket debugger URL", targetID)
			}
			return target.WebSocketDebuggerURL, nil
		}
	}
	return "", fmt.Errorf("%w: %s", ErrTargetNotFound, targetID)
}

func devtoolsListURL(cdpURL string) (string, error) {
	parsed, err := url.Parse(cdpURL)
	if err != nil {
		return "", err
	}
	if parsed.Scheme == "" || parsed.Host == "" {
		return "", fmt.Errorf("invalid CDP URL: %s", cdpURL)
	}
	switch parsed.Scheme {
	case "ws":
		parsed.Scheme = "http"
	case "wss":
		parsed.Scheme = "https"
	case "http", "https":
	default:
		return "", fmt.Errorf("unsupported CDP URL scheme: %s", parsed.Scheme)
	}
	host := parsed.Host
	if parsed.Port() == "" {
		switch parsed.Scheme {
		case "http":
			host = net.JoinHostPort(parsed.Hostname(), "80")
		case "https":
			host = net.JoinHostPort(parsed.Hostname(), "443")
		}
	}
	return (&url.URL{Scheme: parsed.Scheme, Host: host, Path: "/json/list"}).String(), nil
}
