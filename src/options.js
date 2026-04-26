/**
 * @typedef {'auto'|'kitty'|'iterm2'|'block'|'sixel'} RendererName
 */

/**
 * @typedef {object} TerminalCellSize
 * @property {'auto'|'fixed'} mode
 * @property {number} width
 * @property {number} height
 */

/**
 * Parsed options for the main term-browser CLI.
 *
 * @typedef {object} TermBrowserOptions
 * @property {boolean|'auto'} altScreen
 * @property {string} browserChannel
 * @property {Record<string, unknown>} browserLaunchOptions
 * @property {string} browserPath
 * @property {string} playwrightPackage
 * @property {TerminalCellSize} cell
 * @property {boolean} clearEachFrame
 * @property {boolean|'auto'} console
 * @property {string} controlSocket
 * @property {number|undefined} cols
 * @property {number} deviceScaleFactor
 * @property {boolean} display
 * @property {number} frames
 * @property {boolean} headless
 * @property {boolean} help
 * @property {number} intervalMs
 * @property {number} keyScrollPixels
 * @property {string} locale
 * @property {string} profileDir
 * @property {RendererName} renderer
 * @property {number} reservedRows
 * @property {number|undefined} rows
 * @property {string} sessionName
 * @property {string} target
 * @property {string} timezone
 * @property {number} wheelScrollPixels
 */

/**
 * @returns {string}
 */
export function usage() {
  return `Usage:
  term-browser <url-or-html-file> [options]
  term-browser install [browser...] [options]
  term-browser cmd [options] <command> [args...]

Options:
  --interval <seconds>       Refresh interval. Default: 5.
  --frames <count>           Number of frames to render. Default: 0 (forever).
  --once                     Render one frame and exit.
  --cols <count>             Override terminal columns.
  --rows <count>             Override terminal rows.
  --cell <width>x<height>    Terminal cell size in CSS pixels. Default: auto.
  --device-scale-factor <n>  Chromium device scale factor. Default: 1.
  --profile-dir <path>       Persistent profile directory.
                             Default: ~/.local/share/term-browser/profiles/default.
  --browser-path <path>      Use an explicit Chromium/Chrome executable.
  --browser-channel <name>   Use a Playwright browser channel. Default: chrome.
  --playwright-package <mod> Load Chromium from another Playwright-compatible
                             package or module path. Default: playwright-core.
  --browser-launch-options <json>
                             Extra Chromium launch options as JSON. "args" are
                             appended to the built-in Chromium args.
  --headful                  Launch a visible browser window instead of headless.
  --locale <locale>          Browser locale. Default: system locale.
  --timezone <id>            Browser time zone. Default: system time zone.
  --reserved-rows <count>    Rows kept for header/footer chrome. Default: 2.
  --wheel-scroll <pixels>    Pixels per terminal mouse wheel event. Default: 100.
  --key-scroll <pixels>      Pixels per j/k/h/l key scroll. Default: 240.
  --renderer <name>          auto, kitty, iterm2, block, or sixel. Default: auto.
  --session <name>           term-browser control session name. Default: term-browser.
  --control-socket <path>    Override the control socket path.
  --alt-screen               Render in the terminal alternate screen.
  --no-alt-screen            Render in the normal terminal screen.
  --clear-each-frame         Clear the screen before every frame.
  --no-console               Disable built-in keyboard console.
  --no-display               Capture screenshots and print metadata only.
  -h, --help                 Show this help.

Commands:
  Header < / >               Go back/forward.
  Header address bar         Click to edit the current address.
  Left click                 Click the page at the terminal cell position.
  Mouse wheel                Scroll down/up.
  o                          Edit the header address bar.
  :                          Open command prompt: open, snapshot, click, fill,
                             type, press, scroll, reload, back, forward,
                             eval, run-code, js, quit.
  i                          Enter input mode.
  j / k / h / l              Scroll down/up/left/right.
  g / G                      Scroll to top/bottom.
  Ctrl-f / Ctrl-b            Scroll down/up by half a screen.
  < / >                      Go back/forward.
  + / - / 0                  Zoom in/out/reset.
  Enter/Space/Esc/Backspace/Delete
                             Pass the key through to the page.
  r / R                      Redraw/reload.
  q                          Quit.

Examples:
  bin/term-browser install
  bin/term-browser install chrome --dry-run
  bin/term-browser examples/demo.html --once --no-display
  bin/term-browser https://example.com --renderer kitty
  bin/term-browser https://example.com --session tb
  bin/term-browser cmd --session tb snapshot --boxes
`;
}

/**
 * @param {string[]} argv
 * @returns {TermBrowserOptions}
 */
export function parseArgs(argv) {
  const defaultBrowserPath = process.env.TERM_BROWSER_BROWSER_PATH || '';
  const defaultBrowserChannel = process.env.TERM_BROWSER_BROWSER_CHANNEL || (defaultBrowserPath ? '' : 'chrome');
  let browserPathExplicit = Boolean(defaultBrowserPath);
  let browserChannelExplicit = Boolean(process.env.TERM_BROWSER_BROWSER_CHANNEL);
  /** @type {TermBrowserOptions} */
  const options = {
    altScreen: 'auto',
    browserChannel: defaultBrowserChannel,
    browserLaunchOptions: parseJsonObjectOption(process.env.TERM_BROWSER_BROWSER_LAUNCH_OPTIONS || '', 'TERM_BROWSER_BROWSER_LAUNCH_OPTIONS'),
    browserPath: defaultBrowserPath,
    playwrightPackage: process.env.TERM_BROWSER_PLAYWRIGHT_PACKAGE || 'playwright-core',
    cell: { mode: 'auto', width: 10, height: 20 },
    clearEachFrame: false,
    console: 'auto',
    controlSocket: '',
    cols: undefined,
    deviceScaleFactor: 1,
    display: true,
    frames: 0,
    headless: true,
    help: false,
    intervalMs: 5000,
    keyScrollPixels: 240,
    locale: process.env.TERM_BROWSER_LOCALE || '',
    profileDir: process.env.TERM_BROWSER_PROFILE_DIR || '~/.local/share/term-browser/profiles/default',
    renderer: 'auto',
    reservedRows: 2,
    rows: undefined,
    sessionName: process.env.TERM_BROWSER_SESSION || 'term-browser',
    target: '',
    timezone: process.env.TERM_BROWSER_TIMEZONE || '',
    wheelScrollPixels: 100
  };

  for (let index = 0; index < argv.length;) {
    const arg = argv[index];

    switch (arg) {
      case '--interval':
        options.intervalMs = parsePositiveNumber(readValue(argv, index, arg)) * 1000;
        index += 2;
        break;
      case '--frames':
        options.frames = parseNonNegativeInteger(readValue(argv, index, arg), '--frames');
        index += 2;
        break;
      case '--once':
        options.frames = 1;
        index += 1;
        break;
      case '--cols':
        options.cols = parsePositiveInteger(readValue(argv, index, arg), '--cols');
        index += 2;
        break;
      case '--rows':
        options.rows = parsePositiveInteger(readValue(argv, index, arg), '--rows');
        index += 2;
        break;
      case '--cell':
        options.cell = parseCell(readValue(argv, index, arg));
        index += 2;
        break;
      case '--device-scale-factor':
      case '--dpr':
        options.deviceScaleFactor = parsePositiveNumber(readValue(argv, index, arg), '--device-scale-factor');
        index += 2;
        break;
      case '--profile-dir':
        options.profileDir = readNonEmptyValue(argv, index, arg);
        index += 2;
        break;
      case '--browser-path':
        options.browserPath = readNonEmptyValue(argv, index, arg);
        browserPathExplicit = true;
        if (!browserChannelExplicit) {
          options.browserChannel = '';
        }
        index += 2;
        break;
      case '--browser-channel':
        options.browserChannel = readNonEmptyValue(argv, index, arg);
        browserChannelExplicit = true;
        index += 2;
        break;
      case '--playwright-package':
        options.playwrightPackage = readNonEmptyValue(argv, index, arg);
        index += 2;
        break;
      case '--browser-launch-options':
      case '--chromium-launch-options':
        options.browserLaunchOptions = parseJsonObjectOption(readValue(argv, index, arg), arg);
        index += 2;
        break;
      case '--headful':
        options.headless = false;
        index += 1;
        break;
      case '--locale':
        options.locale = readNonEmptyValue(argv, index, arg);
        index += 2;
        break;
      case '--timezone':
        options.timezone = readNonEmptyValue(argv, index, arg);
        index += 2;
        break;
      case '--reserved-rows':
        options.reservedRows = parseNonNegativeInteger(readValue(argv, index, arg), '--reserved-rows');
        index += 2;
        break;
      case '--wheel-scroll':
        options.wheelScrollPixels = parsePositiveInteger(readValue(argv, index, arg), '--wheel-scroll');
        index += 2;
        break;
      case '--key-scroll':
        options.keyScrollPixels = parsePositiveInteger(readValue(argv, index, arg), '--key-scroll');
        index += 2;
        break;
      case '--renderer':
      case '-r':
        options.renderer = /** @type {RendererName} */ (readValue(argv, index, arg).toLowerCase());
        index += 2;
        break;
      case '--session':
        options.sessionName = readValue(argv, index, arg);
        index += 2;
        break;
      case '--control-socket':
        options.controlSocket = readValue(argv, index, arg);
        index += 2;
        break;
      case '-p':
      case '--pixelation':
        options.renderer = /** @type {RendererName} */ (readValue(argv, index, arg).toLowerCase());
        index += 2;
        break;
      case '--alt-screen':
        options.altScreen = true;
        index += 1;
        break;
      case '--no-alt-screen':
        options.altScreen = false;
        index += 1;
        break;
      case '--clear-each-frame':
        options.clearEachFrame = true;
        index += 1;
        break;
      case '--no-console':
        options.console = false;
        index += 1;
        break;
      case '--no-display':
        options.display = false;
        index += 1;
        break;
      case '-h':
      case '--help':
        options.help = true;
        index += 1;
        break;
      case '--':
        index += 1;
        for (; index < argv.length; index += 1) {
          setTarget(options, argv[index]);
        }
        break;
      default:
        if (arg.startsWith('-')) {
          throw new Error(`unknown option: ${arg}`);
        }
        setTarget(options, arg);
        index += 1;
        break;
    }
  }

  const allowedRenderers = new Set(['auto', 'kitty', 'iterm2', 'block', 'sixel']);
  if (!allowedRenderers.has(options.renderer)) {
    throw new Error('--renderer must be auto, kitty, iterm2, block, or sixel');
  }

  if (!options.sessionName.trim()) {
    throw new Error('--session must not be empty');
  }

  if (options.controlSocket && !options.controlSocket.trim()) {
    throw new Error('--control-socket must not be empty');
  }

  if (options.browserPath && options.browserChannel && browserPathExplicit && browserChannelExplicit) {
    throw new Error('--browser-path and --browser-channel cannot be used together');
  }

  return options;
}

/**
 * @param {string[]} argv
 * @param {number} index
 * @param {string} optionName
 * @returns {string}
 */
function readValue(argv, index, optionName) {
  if (index + 1 >= argv.length) {
    throw new Error(`${optionName} needs a value`);
  }
  return argv[index + 1];
}

/**
 * @param {string[]} argv
 * @param {number} index
 * @param {string} optionName
 * @returns {string}
 */
function readNonEmptyValue(argv, index, optionName) {
  const value = readValue(argv, index, optionName);
  if (!value.trim()) {
    throw new Error(`${optionName} must not be empty`);
  }
  return value;
}

/**
 * @param {string} value
 * @param {string} optionName
 * @returns {Record<string, unknown>}
 */
function parseJsonObjectOption(value, optionName) {
  if (!value) return {};

  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(`${optionName} must be valid JSON`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${optionName} must be a JSON object`);
  }

  if ('args' in parsed) {
    const args = /** @type {{ args?: unknown }} */ (parsed).args;
    if (!Array.isArray(args) || !args.every((item) => typeof item === 'string')) {
      throw new Error(`${optionName}.args must be an array of strings`);
    }
  }

  return /** @type {Record<string, unknown>} */ (parsed);
}

/**
 * @param {TermBrowserOptions} options
 * @param {string} value
 * @returns {void}
 */
function setTarget(options, value) {
  if (options.target) {
    throw new Error('only one url-or-html-file is supported');
  }
  options.target = value;
}

/**
 * @param {string} value
 * @param {string} [optionName]
 * @returns {number}
 */
function parsePositiveNumber(value, optionName = '--interval') {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new Error(`${optionName} must be a positive number`);
  }
  return number;
}

/**
 * @param {string} value
 * @param {string} optionName
 * @returns {number}
 */
function parsePositiveInteger(value, optionName) {
  if (!/^[0-9]+$/.test(value) || Number.parseInt(value, 10) <= 0) {
    throw new Error(`${optionName} must be a positive integer`);
  }
  return Number.parseInt(value, 10);
}

/**
 * @param {string} value
 * @param {string} optionName
 * @returns {number}
 */
function parseNonNegativeInteger(value, optionName) {
  if (!/^[0-9]+$/.test(value)) {
    throw new Error(`${optionName} must be a non-negative integer`);
  }
  return Number.parseInt(value, 10);
}

/**
 * @param {string} value
 * @returns {TerminalCellSize}
 */
function parseCell(value) {
  if (value === 'auto') {
    return { mode: 'auto', width: 10, height: 20 };
  }
  const match = value.match(/^([1-9][0-9]*)x([1-9][0-9]*)$/);
  if (!match) {
    throw new Error('--cell must be auto or <width>x<height>');
  }
  return {
    mode: 'fixed',
    width: Number.parseInt(match[1], 10),
    height: Number.parseInt(match[2], 10)
  };
}
