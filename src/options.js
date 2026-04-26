export function usage() {
  return `Usage:
  term-browser <url-or-html-file> [options]

Options:
  --interval <seconds>       Refresh interval. Default: 5.
  --frames <count>           Number of frames to render. Default: 0 (forever).
  --once                     Render one frame and exit.
  --cols <count>             Override terminal columns.
  --rows <count>             Override terminal rows.
  --cell <width>x<height>    Terminal cell size in CSS pixels. Default: auto.
  --reserved-rows <count>    Rows kept for header/footer chrome. Default: 2.
  --wheel-scroll <pixels>    Pixels per terminal mouse wheel event. Default: 100.
  --key-scroll <pixels>      Pixels per j/k/h/l key scroll. Default: 240.
  --renderer <name>          auto, kitty, iterm2, block, or sixel. Default: auto.
  --backend <name>           direct or playwright-cli. Default: direct.
  --session <name>           term-browser control session name. Default: term-browser.
  --control-socket <path>    Override the control socket path.
  --playwright-browser <name> Browser for playwright-cli backend. Default: chromium.
  --playwright-cli <path>    playwright-cli executable. Default: playwright-cli.
  --close-playwright-session Close playwright-cli session on exit.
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
  Ctrl-o / Ctrl-l            Go back/forward.
  Enter/Space/Esc/Backspace/Delete
                             Pass the key through to the page.
  b / f                      Go back/forward.
  r / R                      Redraw/reload.
  q                          Quit.

Examples:
  bin/term-browser examples/demo.html --once --no-display
  bin/term-browser https://example.com --renderer kitty
  bin/term-browser https://example.com --session tb
  bin/term-browser cmd --session tb snapshot --boxes
  bin/term-browser https://example.com --backend playwright-cli --session tb
  bin/term-browser https://example.com --backend direct
`;
}

export function parseArgs(argv) {
  const options = {
    altScreen: 'auto',
    backend: 'direct',
    cell: { mode: 'auto', width: 10, height: 20 },
    clearEachFrame: false,
    closePlaywrightSession: false,
    console: 'auto',
    controlSocket: '',
    cols: undefined,
    display: true,
    frames: 0,
    help: false,
    intervalMs: 5000,
    keyScrollPixels: 240,
    playwrightBrowser: 'chromium',
    playwrightCli: 'playwright-cli',
    playwrightSession: process.env.PLAYWRIGHT_CLI_SESSION || 'term-browser',
    renderer: 'auto',
    reservedRows: 2,
    rows: undefined,
    target: '',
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
        options.renderer = readValue(argv, index, arg).toLowerCase();
        index += 2;
        break;
      case '--backend':
        options.backend = readValue(argv, index, arg).toLowerCase();
        index += 2;
        break;
      case '--session':
        options.playwrightSession = readValue(argv, index, arg);
        index += 2;
        break;
      case '--control-socket':
        options.controlSocket = readValue(argv, index, arg);
        index += 2;
        break;
      case '--playwright-browser':
        options.playwrightBrowser = readValue(argv, index, arg);
        index += 2;
        break;
      case '--playwright-cli':
        options.playwrightCli = readValue(argv, index, arg);
        index += 2;
        break;
      case '--close-playwright-session':
        options.closePlaywrightSession = true;
        index += 1;
        break;
      case '-p':
      case '--pixelation':
        options.renderer = readValue(argv, index, arg).toLowerCase();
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

  const allowedBackends = new Set(['direct', 'playwright-cli']);
  if (!allowedBackends.has(options.backend)) {
    throw new Error('--backend must be direct or playwright-cli');
  }

  if (!options.playwrightSession.trim()) {
    throw new Error('--session must not be empty');
  }

  if (options.controlSocket && !options.controlSocket.trim()) {
    throw new Error('--control-socket must not be empty');
  }

  if (!options.playwrightBrowser.trim()) {
    throw new Error('--playwright-browser must not be empty');
  }

  if (!options.playwrightCli.trim()) {
    throw new Error('--playwright-cli must not be empty');
  }

  return options;
}

function readValue(argv, index, optionName) {
  if (index + 1 >= argv.length) {
    throw new Error(`${optionName} needs a value`);
  }
  return argv[index + 1];
}

function setTarget(options, value) {
  if (options.target) {
    throw new Error('only one url-or-html-file is supported');
  }
  options.target = value;
}

function parsePositiveNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new Error('--interval must be a positive number');
  }
  return number;
}

function parsePositiveInteger(value, optionName) {
  if (!/^[0-9]+$/.test(value) || Number.parseInt(value, 10) <= 0) {
    throw new Error(`${optionName} must be a positive integer`);
  }
  return Number.parseInt(value, 10);
}

function parseNonNegativeInteger(value, optionName) {
  if (!/^[0-9]+$/.test(value)) {
    throw new Error(`${optionName} must be a non-negative integer`);
  }
  return Number.parseInt(value, 10);
}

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
