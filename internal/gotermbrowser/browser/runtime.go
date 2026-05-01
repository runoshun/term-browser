package browser

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/chromedp/cdproto/emulation"
	"github.com/chromedp/cdproto/input"
	"github.com/chromedp/cdproto/page"
	"github.com/chromedp/chromedp"
	"github.com/chromedp/chromedp/kb"
)

type Options struct {
	BrowserLaunchOptions map[string]any
	BrowserPath          string
	CDPPort              int
	CDPURL               string
	Cwd                  string
	DeviceScaleFactor    float64
	Headless             bool
	Locale               string
	NavigationTimeout    time.Duration
	ProfileDir           string
	Timezone             string
}

const (
	renderReadyWaitMilliseconds  = 250
	scrollStableWaitMilliseconds = 350
	waitContextSlack             = 500 * time.Millisecond
)

type Runtime struct {
	cancel      context.CancelFunc
	cdpURL      string
	ctx         context.Context
	cwd         string
	deviceScale float64
	localServer *LocalServer
	mu          sync.Mutex
	navTimeout  time.Duration
	viewportH   int
	viewportW   int
	zoom        float64
}

func New(options Options) (*Runtime, error) {
	cwd := options.Cwd
	if cwd == "" {
		var err error
		cwd, err = os.Getwd()
		if err != nil {
			return nil, err
		}
	}
	ctx, cancel, err := newContext(options)
	if err != nil {
		return nil, err
	}
	runtime := &Runtime{
		cancel:      cancel,
		cdpURL:      options.CDPEndpoint(),
		ctx:         ctx,
		cwd:         cwd,
		deviceScale: defaultFloat(options.DeviceScaleFactor, 1),
		navTimeout:  defaultDuration(options.NavigationTimeout, 10*time.Second),
		zoom:        1,
	}
	if err := chromedp.Run(ctx); err != nil {
		runtime.Close()
		if strings.TrimSpace(options.CDPURL) != "" {
			return nil, fmt.Errorf("failed to connect to Chrome at %s: %s", options.CDPURL, err)
		}
		return nil, fmt.Errorf("failed to launch Chrome: %s", chromeLaunchError(err))
	}
	if options.Timezone != "" {
		_ = chromedp.Run(ctx, chromedp.ActionFunc(func(ctx context.Context) error {
			return emulation.SetTimezoneOverride(options.Timezone).Do(ctx)
		}))
	}
	return runtime, nil
}

func newContext(options Options) (context.Context, context.CancelFunc, error) {
	if endpoint := strings.TrimSpace(options.CDPURL); endpoint != "" {
		allocCtx, allocCancel := chromedp.NewRemoteAllocator(context.Background(), endpoint)
		ctx, cancel := chromedp.NewContext(allocCtx)
		return ctx, func() { cancel(); allocCancel() }, nil
	}
	execPath, err := FindChrome(options.BrowserPath)
	if err != nil {
		return nil, nil, err
	}
	allocatorOptions := append(chromedp.DefaultExecAllocatorOptions[:],
		chromedp.ExecPath(execPath),
		chromedp.Flag("no-sandbox", true),
		chromedp.Flag("disable-dev-shm-usage", true),
		chromedp.Flag("headless", options.Headless),
	)
	if options.ProfileDir != "" {
		allocatorOptions = append(allocatorOptions, chromedp.UserDataDir(expandUser(options.ProfileDir)))
	}
	if options.Locale != "" {
		allocatorOptions = append(allocatorOptions, chromedp.Flag("lang", options.Locale))
	}
	if options.CDPPort > 0 {
		allocatorOptions = append(allocatorOptions, chromedp.Flag("remote-debugging-port", fmt.Sprintf("%d", options.CDPPort)))
		allocatorOptions = append(allocatorOptions, chromedp.Flag("remote-debugging-address", "127.0.0.1"))
	}
	for _, arg := range launchArgs(options.BrowserLaunchOptions) {
		name, value := splitLaunchArg(arg)
		allocatorOptions = append(allocatorOptions, chromedp.Flag(name, value))
	}
	allocCtx, allocCancel := chromedp.NewExecAllocator(context.Background(), allocatorOptions...)
	ctx, cancel := chromedp.NewContext(allocCtx)
	return ctx, func() { cancel(); allocCancel() }, nil
}

func (o Options) CDPEndpoint() string {
	if strings.TrimSpace(o.CDPURL) != "" {
		return strings.TrimSpace(o.CDPURL)
	}
	if o.CDPPort > 0 {
		return fmt.Sprintf("http://127.0.0.1:%d/", o.CDPPort)
	}
	return ""
}

func (r *Runtime) CDPEndpoint() string {
	return r.cdpURL
}

func (r *Runtime) TargetID() string {
	contextInfo := chromedp.FromContext(r.ctx)
	if contextInfo == nil || contextInfo.Target == nil {
		return ""
	}
	return string(contextInfo.Target.TargetID)
}

func (r *Runtime) Close() {
	r.mu.Lock()
	server := r.localServer
	r.localServer = nil
	cancel := r.cancel
	r.cancel = nil
	r.mu.Unlock()
	_ = server.Close()
	if cancel != nil {
		cancel()
	}
}

func (r *Runtime) Navigate(address string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	resolved, err := ResolveAddress(address, r.cwd)
	if err != nil {
		return err
	}
	previous := r.localServer
	ctx, cancel := context.WithTimeout(r.ctx, r.navTimeout)
	defer cancel()
	if err := chromedp.Run(ctx, chromedp.ActionFunc(func(ctx context.Context) error {
		committed := make(chan struct{}, 1)
		chromedp.ListenTarget(ctx, func(event any) {
			navigated, ok := event.(*page.EventFrameNavigated)
			if ok && navigated.Frame.ParentID == "" {
				select {
				case committed <- struct{}{}:
				default:
				}
			}
		})
		if _, _, _, _, err := page.Navigate(resolved.URL).Do(ctx); err != nil {
			return err
		}
		select {
		case <-committed:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	})); err != nil {
		_ = resolved.Server.Close()
		return fmt.Errorf("navigation failed: %w", err)
	}
	r.localServer = resolved.Server
	_ = previous.Close()
	if err := r.applyZoomLocked(); err != nil {
		return err
	}
	return nil
}

func (r *Runtime) Resize(width, height int) error {
	if width <= 0 || height <= 0 {
		return fmt.Errorf("viewport must be positive")
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.viewportW == width && r.viewportH == height {
		return nil
	}
	if err := chromedp.Run(r.ctx, chromedp.ActionFunc(func(ctx context.Context) error {
		return emulation.SetDeviceMetricsOverride(int64(width), int64(height), r.deviceScale, false).Do(ctx)
	})); err != nil {
		return fmt.Errorf("resize failed: %w", err)
	}
	r.viewportW = width
	r.viewportH = height
	return nil
}

func (r *Runtime) Screenshot() ([]byte, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := r.waitForRenderReadyLocked(); err != nil {
		return nil, err
	}
	var data []byte
	if err := chromedp.Run(r.ctx, chromedp.ActionFunc(func(ctx context.Context) error {
		var err error
		data, err = page.CaptureScreenshot().WithFormat(page.CaptureScreenshotFormatPng).Do(ctx)
		return err
	})); err != nil {
		return nil, fmt.Errorf("screenshot failed: %w", err)
	}
	if len(data) == 0 {
		return nil, fmt.Errorf("screenshot failed: empty PNG")
	}
	return data, nil
}

func (r *Runtime) CurrentURL() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	var href string
	if err := chromedp.Run(r.ctx, chromedp.Evaluate(`location.href`, &href)); err != nil {
		return ""
	}
	return href
}

func (r *Runtime) IsLoading() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	var loading bool
	if err := chromedp.Run(r.ctx, chromedp.Evaluate(`document.readyState !== "complete"`, &loading)); err != nil {
		return true
	}
	return loading
}

func (r *Runtime) Click(x, y int) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := chromedp.Run(r.ctx, chromedp.ActionFunc(func(ctx context.Context) error {
		if err := input.DispatchMouseEvent(input.MouseMoved, float64(x), float64(y)).Do(ctx); err != nil {
			return err
		}
		if err := input.DispatchMouseEvent(input.MousePressed, float64(x), float64(y)).WithButton(input.Left).WithClickCount(1).Do(ctx); err != nil {
			return err
		}
		return input.DispatchMouseEvent(input.MouseReleased, float64(x), float64(y)).WithButton(input.Left).WithClickCount(1).Do(ctx)
	})); err != nil {
		return err
	}
	return r.waitForRenderReadyLocked()
}

func (r *Runtime) MoveMouse(x, y int) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := chromedp.Run(r.ctx, chromedp.ActionFunc(func(ctx context.Context) error {
		return input.DispatchMouseEvent(input.MouseMoved, float64(x), float64(y)).Do(ctx)
	}), chromedp.Evaluate(virtualMouseOverlayScript(x, y), nil)); err != nil {
		return err
	}
	return r.waitForRenderReadyLocked()
}

func (r *Runtime) HideVirtualMouse() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return chromedp.Run(r.ctx, chromedp.Evaluate(`(() => {
document.getElementById("term-browser-virtual-mouse")?.remove();
})()`, nil))
}

func (r *Runtime) ScrollBy(deltaX, deltaY int) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	expression := fmt.Sprintf(`(() => {
const scroller = document.scrollingElement || document.documentElement;
scroller.scrollLeft += %d;
scroller.scrollTop += %d;
})()`, deltaX, deltaY)
	if err := chromedp.Run(r.ctx, chromedp.Evaluate(expression, nil)); err != nil {
		return err
	}
	return r.waitForScrollStableLocked()
}

func (r *Runtime) ScrollTo(position string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	target := "0"
	if position == "bottom" {
		target = "scroller.scrollHeight"
	}
	expression := `(() => {
const scroller = document.scrollingElement || document.documentElement;
scroller.scrollTop = ` + target + `;
})()`
	if err := chromedp.Run(r.ctx, chromedp.Evaluate(expression, nil)); err != nil {
		return err
	}
	return r.waitForScrollStableLocked()
}

func (r *Runtime) TypeText(text string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := chromedp.Run(r.ctx, chromedp.ActionFunc(func(ctx context.Context) error {
		return input.InsertText(text).Do(ctx)
	})); err != nil {
		return err
	}
	return r.waitForRenderReadyLocked()
}

func (r *Runtime) Press(key string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := chromedp.Run(r.ctx, chromedp.KeyEvent(normalizeKey(key))); err != nil {
		return err
	}
	return r.waitForRenderReadyLocked()
}

func (r *Runtime) Reload() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	ctx, cancel := context.WithTimeout(r.ctx, r.navTimeout)
	defer cancel()
	if err := chromedp.Run(ctx, chromedp.ActionFunc(func(ctx context.Context) error {
		return page.Reload().Do(ctx)
	})); err != nil {
		return err
	}
	return r.waitForRenderReadyLocked()
}

func (r *Runtime) Back() error {
	return r.history(`history.back()`)
}

func (r *Runtime) Forward() error {
	return r.history(`history.forward()`)
}

func (r *Runtime) SetZoom(value float64) (float64, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if value < 0.25 {
		value = 0.25
	}
	if value > 4 {
		value = 4
	}
	r.zoom = value
	return r.zoom, r.applyZoomLocked()
}

func (r *Runtime) ZoomBy(delta float64) (float64, error) {
	return r.SetZoom(r.zoom + delta)
}

func (r *Runtime) ResetZoom() (float64, error) {
	return r.SetZoom(1)
}

func (r *Runtime) WaitForRenderReady() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.waitForRenderReadyLocked()
}

func (r *Runtime) history(expression string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := chromedp.Run(r.ctx, chromedp.Evaluate(expression, nil)); err != nil {
		return err
	}
	return r.waitForRenderReadyLocked()
}

func (r *Runtime) applyZoomLocked() error {
	expression := fmt.Sprintf(`document.documentElement.style.zoom = %q`, zoomString(r.zoom))
	if err := chromedp.Run(r.ctx, chromedp.Evaluate(expression, nil)); err != nil {
		return err
	}
	return r.waitForRenderReadyLocked()
}

func (r *Runtime) waitForRenderReadyLocked() error {
	return r.evaluateBestEffortWait(waitForRenderReadyScript(), renderReadyWaitMilliseconds)
}

func (r *Runtime) waitForScrollStableLocked() error {
	return r.evaluateBestEffortWait(waitForScrollStableScript(), scrollStableWaitMilliseconds)
}

func (r *Runtime) evaluateBestEffortWait(script string, timeoutMilliseconds int) error {
	ctx, cancel := context.WithTimeout(r.ctx, time.Duration(timeoutMilliseconds)*time.Millisecond+waitContextSlack)
	defer cancel()
	err := chromedp.Run(ctx, chromedp.Evaluate(script, nil))
	if err != nil && errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return nil
	}
	return err
}

func waitForRenderReadyScript() string {
	return fmt.Sprintf(`new Promise(resolve => {
let done = false;
const finish = () => {
  if (done) return;
  done = true;
  resolve();
};
setTimeout(finish, %d);
requestAnimationFrame(() => requestAnimationFrame(finish));
})`, renderReadyWaitMilliseconds)
}

func waitForScrollStableScript() string {
	return fmt.Sprintf(`new Promise(resolve => {
let done = false;
const finish = () => {
  if (done) return;
  done = true;
  resolve();
};
setTimeout(finish, %d);
const position = () => {
  const scroller = document.scrollingElement || document.documentElement;
  return scroller.scrollLeft + "," + scroller.scrollTop;
};
let previous = position();
let stable = 0;
const tick = () => {
  if (done) return;
  const current = position();
  stable = current === previous ? stable + 1 : 0;
  previous = current;
  if (stable >= 2) return finish();
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
})`, scrollStableWaitMilliseconds)
}

func launchArgs(value map[string]any) []string {
	raw, ok := value["args"]
	if !ok {
		return nil
	}
	items, ok := raw.([]any)
	if !ok {
		return nil
	}
	args := make([]string, 0, len(items))
	for _, item := range items {
		args = append(args, fmt.Sprint(item))
	}
	return args
}

func splitLaunchArg(arg string) (string, any) {
	arg = strings.TrimPrefix(arg, "--")
	if before, after, ok := strings.Cut(arg, "="); ok {
		return before, after
	}
	return arg, true
}

func virtualMouseOverlayScript(x, y int) string {
	return fmt.Sprintf(`(() => {
const id = "term-browser-virtual-mouse";
let cursor = document.getElementById(id);
if (!cursor) {
  cursor = document.createElement("div");
  cursor.id = id;
  document.documentElement.appendChild(cursor);
}
Object.assign(cursor.style, {
  position: "fixed",
  left: "%dpx",
  top: "%dpx",
  width: "13px",
  height: "13px",
  transform: "translate(-50%%, -50%%)",
  border: "2px solid #00e5ff",
  borderRadius: "999px",
  background: "rgba(0, 0, 0, 0.18)",
  boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.85), 0 0 8px rgba(0, 229, 255, 0.9)",
  boxSizing: "border-box",
  pointerEvents: "none",
  zIndex: "2147483647"
});
})()`, x, y)
}

func normalizeKey(key string) string {
	switch key {
	case " ", "Space":
		return " "
	case "Backspace":
		return kb.Backspace
	case "Delete":
		return kb.Delete
	case "Enter", "Return":
		return kb.Enter
	case "Escape", "Esc":
		return kb.Escape
	case "Tab":
		return kb.Tab
	case "ArrowDown":
		return kb.ArrowDown
	case "ArrowLeft":
		return kb.ArrowLeft
	case "ArrowRight":
		return kb.ArrowRight
	case "ArrowUp":
		return kb.ArrowUp
	case "End":
		return kb.End
	case "Home":
		return kb.Home
	case "PageDown":
		return kb.PageDown
	case "PageUp":
		return kb.PageUp
	}
	switch strings.ToLower(key) {
	case "space":
		return " "
	case "esc":
		return kb.Escape
	case "return":
		return kb.Enter
	default:
		return key
	}
}

func zoomString(value float64) string {
	if value == 1 {
		return ""
	}
	data, _ := json.Marshal(value)
	return string(data)
}

func defaultDuration(value, fallback time.Duration) time.Duration {
	if value > 0 {
		return value
	}
	return fallback
}

func defaultFloat(value, fallback float64) float64 {
	if value > 0 {
		return value
	}
	return fallback
}

func ExpandUser(path string) string {
	return expandUser(filepath.Clean(path))
}

func chromeLaunchError(err error) string {
	message := err.Error()
	if strings.Contains(message, "SingletonLock") || strings.Contains(message, "ProcessSingleton") {
		return message + " (profile directory is already in use; pass --profile-dir to use a separate Go profile)"
	}
	return message
}
