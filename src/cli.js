import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import {
  controlCommandFromArgs,
  controlUsage,
  createControlServer,
  parseControlArgs,
  sendControlCommand
} from './control.js';
import { createBrowserRuntime } from './runtime.js';
import { parseArgs, usage } from './options.js';
import { createRenderer, renderers } from './renderers/index.js';
import { TerminalSession } from './terminal.js';

async function runControlCli(argv) {
  const options = parseControlArgs(argv);
  if (options.help) {
    process.stdout.write(controlUsage());
    return;
  }

  const command = controlCommandFromArgs(options.commandArgs);
  const response = await sendControlCommand({
    command,
    sessionName: options.sessionName,
    socketPath: options.socketPath,
    timeoutMs: options.timeoutMs
  });

  if (options.json) {
    process.stdout.write(JSON.stringify(response, null, 2) + '\n');
    return;
  }

  const output = response.output ?? response.panelText ?? response.message ?? '';
  if (output) {
    process.stdout.write(String(output));
    if (!String(output).endsWith('\n')) process.stdout.write('\n');
  }
}

export async function runCli(argv) {
  if (argv[0] === 'cmd' || argv[0] === 'command' || argv[0] === 'control') {
    await runControlCli(argv.slice(1));
    return;
  }

  const options = parseArgs(argv);

  if (options.help) {
    process.stdout.write(usage());
    return;
  }

  if (!options.target) {
    process.stdout.write(usage());
    process.exitCode = 2;
    return;
  }

  if (options.renderer === 'sixel') {
    throw new Error('renderer "sixel" is not supported yet. Use kitty, iterm2, or block.');
  }

  const rendererName = options.renderer === 'auto' ? detectRenderer() : options.renderer;
  if (!renderers.has(rendererName)) {
    throw new Error(`unknown renderer: ${options.renderer}`);
  }

  const renderer = createRenderer(rendererName);
  const rendererState = renderer.name === 'kitty' ? { placementId: 1 } : {};
  const runtime = await createBrowserRuntime(options);
  const terminal = new TerminalSession({
    altScreen: options.altScreen,
    clearEachFrame: options.clearEachFrame,
    console: options.console,
    display: options.display,
    frames: options.frames,
    input: process.stdin,
    output: process.stdout
  });

  let rendered = 0;
  let lastFrame = undefined;
  let renderRequested = false;
  let quitRequested = false;
  let lastMessage = '';
  let panelText = '';
  let interrupted = false;
  let controlServer = undefined;
  let controlQueue = Promise.resolve();
  let wakeWait = () => {};

  const requestRender = (message = '', panel = '') => {
    lastMessage = message;
    panelText = panel;
    renderRequested = true;
    wakeWait();
    return commandResult(message, panel);
  };

  const commands = {
    async open(address) {
      if (!address.trim()) {
        return requestRender('usage: open <url-or-html-file>');
      }
      await runtime.navigate(address);
      return requestRender('opened');
    },
    async scroll(value = '600') {
      if (!/^-?\d+$/.test(value.trim())) {
        return requestRender('usage: scroll <pixels>');
      }
      await runtime.scroll(Number.parseInt(value, 10));
      return requestRender(`scrolled ${value.trim()}`);
    },
    async reload() {
      await runtime.reload();
      return requestRender('reloaded');
    },
    async back() {
      await runtime.back();
      return requestRender('back');
    },
    async forward() {
      await runtime.forward();
      return requestRender('forward');
    },
    async snapshot(args) {
      const snapshotOptions = parseSnapshotCommand(args);
      const text = await runtime.snapshot(snapshotOptions);
      return requestRender('snapshot', text);
    },
    async click(args) {
      const { button, target } = parseTargetButtonCommand(args, 'click');
      await runtime.clickTarget(target, button);
      return requestRender(`clicked ${target}`);
    },
    async dblclick(args) {
      const { button, target } = parseTargetButtonCommand(args, 'dblclick');
      await runtime.dblclickTarget(target, button);
      return requestRender(`dblclicked ${target}`);
    },
    async hover(args) {
      const target = requiredSingleArg(args, 'hover <target>');
      await runtime.hoverTarget(target);
      return requestRender(`hovered ${target}`);
    },
    async fill(args) {
      const { submit, target, text } = parseFillCommand(args);
      await runtime.fillTarget(target, text, { submit });
      return requestRender(`filled ${target}`);
    },
    async type(args) {
      const text = parseCommandArgs(args).join(' ');
      if (!text) {
        return requestRender('usage: type <text>');
      }
      await runtime.typeText(text);
      return requestRender('typed');
    },
    async press(args) {
      const key = requiredSingleArg(args, 'press <key>');
      await runtime.press(key);
      return requestRender(`pressed ${key}`);
    },
    async check(args) {
      const target = requiredSingleArg(args, 'check <target>');
      await runtime.checkTarget(target);
      return requestRender(`checked ${target}`);
    },
    async uncheck(args) {
      const target = requiredSingleArg(args, 'uncheck <target>');
      await runtime.uncheckTarget(target);
      return requestRender(`unchecked ${target}`);
    },
    async select(args) {
      const tokens = parseCommandArgs(args);
      if (tokens.length < 2) {
        return requestRender('usage: select <target> <value>');
      }
      await runtime.selectTarget(tokens[0], tokens.slice(1).join(' '));
      return requestRender(`selected ${tokens[0]}`);
    },
    async eval(args) {
      const tokens = parseCommandArgs(args);
      if (tokens.length === 0) {
        return requestRender('usage: eval <expression-or-function> [target]');
      }
      const result = await runtime.evaluateTarget(tokens[0], tokens[1] || '');
      return showCommandResult('eval', result);
    },
    async runCode(source) {
      if (!source.trim()) {
        return requestRender('usage: run-code <page-function>');
      }
      const result = await runtime.runCode(source);
      return showCommandResult('run-code', result);
    },
    async js(expression) {
      if (!expression.trim()) {
        return requestRender('usage: js <expression>');
      }
      const result = await runtime.evaluate(expression);
      return showCommandResult('js', result);
    },
    quit() {
      quitRequested = true;
      wakeWait();
      return commandResult('quit');
    }
  };

  function showCommandResult(label, result) {
    const text = `${label}: ${formatValue(result)}`;
    if (text.includes('\n') || text.length > (terminal.width || 80)) {
      return requestRender(label, text);
    }
    return requestRender(text);
  }

  function enqueueControlCommand(source) {
    const run = async () => ({
      ...(await runCommand(source)),
      url: runtime.currentUrl()
    });
    const next = controlQueue.then(run, run);
    controlQueue = next.catch(() => {});
    return next;
  }

  async function runCommand(source) {
    const command = source.trim();
    if (!command) {
      lastMessage = '';
      return commandResult('');
    }

    const [name, rest = ''] = splitCommand(command);
    switch (name) {
      case 'q':
      case 'quit':
      case 'exit':
        return commands.quit();
      case 'o':
      case 'open':
      case 'goto':
        return await commands.open(rest);
      case 'scroll':
        return await commands.scroll(rest || '600');
      case 'mousewheel':
        return await commands.scroll(parseMouseWheelCommand(rest));
      case 'snapshot':
        return await commands.snapshot(rest);
      case 'click':
        return await commands.click(rest);
      case 'dblclick':
        return await commands.dblclick(rest);
      case 'hover':
        return await commands.hover(rest);
      case 'fill':
        return await commands.fill(rest);
      case 'type':
        return await commands.type(rest);
      case 'press':
        return await commands.press(rest);
      case 'check':
        return await commands.check(rest);
      case 'uncheck':
        return await commands.uncheck(rest);
      case 'select':
        return await commands.select(rest);
      case 'eval':
        return await commands.eval(rest);
      case 'run-code':
      case 'run':
        return await commands.runCode(rest);
      case 'r':
      case 'redraw':
      case 'refresh':
        return requestRender('redraw');
      case 'reload':
        return await commands.reload();
      case 'back':
        return await commands.back();
      case 'forward':
        return await commands.forward();
      case 'js':
        return await commands.js(rest);
      case 'help':
      case '?':
        return requestRender('help', commandHelp());
      default:
        return await commands.open(command);
    }
  }

  async function handleKey(key) {
    switch (key) {
      case '\u0003':
      case 'q':
        quitRequested = true;
        break;
      case 'r':
        requestRender('redraw');
        break;
      case 'R':
        await commands.reload();
        break;
      case 'o': {
        const address = await terminal.prompt('open> ');
        await commands.open(address);
        break;
      }
      case ':': {
        const command = await terminal.prompt(':');
        await runCommand(command);
        break;
      }
      case 'j':
        await commands.scroll(String(options.keyScrollPixels));
        break;
      case 'k':
        await commands.scroll(String(-options.keyScrollPixels));
        break;
      case 'b':
        await commands.back();
        break;
      case 'f':
        await commands.forward();
        break;
      case '?':
        requestRender('help', commandHelp());
        break;
      default:
        break;
    }
  }

  async function handleInput(input) {
    if (input && typeof input === 'object' && input.type === 'mouse') {
      await handleMouse(input);
      return;
    }
    await handleKey(input);
  }

  async function handleMouse(mouse) {
    if (mouse.action === 'wheel') {
      if (mouse.button === 'wheelUp') {
        await commands.scroll(String(-options.wheelScrollPixels));
      } else if (mouse.button === 'wheelDown') {
        await commands.scroll(String(options.wheelScrollPixels));
      }
      return;
    }

    if (mouse.action !== 'press' || mouse.button !== 'left' || !lastFrame) {
      return;
    }

    const point = browserPointFromMouse(mouse, lastFrame);
    if (!point) return;

    await runtime.click(point.x, point.y);
    requestRender(`clicked ${point.x},${point.y}`);
  }

  const onSigint = () => {
    interrupted = true;
    quitRequested = true;
    wakeWait();
  };
  process.once('SIGINT', onSigint);

  try {
    await runtime.start();
    await runtime.navigate(options.target);
    controlServer = await createControlServer({
      onCommand: enqueueControlCommand,
      sessionName: options.playwrightSession,
      socketPath: options.controlSocket
    });
    terminal.start();
    await terminal.detectCellSize({ cell: options.cell });

    while (true) {
      renderRequested = false;
      let frame;
      try {
        frame = await captureFrame({ options, panelText, renderer, rendererState, runtime, terminal, frameNumber: rendered + 1, lastMessage });
      } catch (error) {
        const message = fitText(`error: ${errorMessage(error)}`, terminal.width || options.cols || 80);
        lastMessage = message;
        panelText = '';
        frame = captureErrorFrame({ error, options, renderer, runtime, terminal, frameNumber: rendered + 1, lastMessage });
      }
      lastFrame = frame;
      rendered += 1;

      if (!options.display) {
        process.stdout.write(formatCaptureSummary(frame));
      } else if (terminal.isTerminalDisplay) {
        terminal.render(frame.output, frame.status, frame.footer);
      } else {
        process.stdout.write(frame.output);
        if (!frame.output.endsWith('\n')) process.stdout.write('\n');
      }

      if (options.frames > 0 && rendered >= options.frames) {
        break;
      }

      if (!terminal.inputActive) {
        await interruptibleDelay(options.intervalMs, (wake) => {
          wakeWait = wake;
        });
      } else {
        const deadline = Date.now() + options.intervalMs;
        while (Date.now() < deadline) {
          const key = await terminal.readKey(Math.min(100, deadline - Date.now()));
          if (key) {
            try {
              await handleInput(key);
            } catch (error) {
              requestRender(fitText(`error: ${errorMessage(error)}`, terminal.width || 80));
            }
          }
          if (quitRequested || renderRequested) break;
        }
      }

      if (quitRequested) break;
    }
  } finally {
    process.off('SIGINT', onSigint);
    wakeWait = () => {};
    if (terminal.terminalStarted && typeof renderer.cleanup === 'function') {
      terminal.output.write(renderer.cleanup({
        ...rendererState,
        passthrough: renderer.name === 'kitty' ? detectKittyPassthrough(terminal) : 'none'
      }));
    }
    terminal.stop();
    await controlServer?.close();
    await runtime.close();
    if (interrupted) {
      process.exitCode = 130;
    }
  }
}

function captureErrorFrame({ error, options, renderer, runtime, terminal, frameNumber, lastMessage }) {
  const layout = terminal.layout({
    cols: options.cols,
    rows: options.rows,
    reservedRows: options.reservedRows,
    cell: options.cell
  });
  const capturedAt = new Date();
  const pageUrl = safeCurrentUrl(runtime);
  const message = `error: ${errorMessage(error)}`;
  const output = options.display ? formatTextPanel(message, layout) : '';

  return {
    capturedAt,
    error: errorMessage(error),
    footer: fitText(`${lastMessage ? `${lastMessage} | ` : ''}${keySummary()}`, layout.cols),
    frameNumber,
    layout,
    output,
    pageUrl,
    renderer: renderer.name,
    screenshotBytes: 0,
    status: fitText(`term-browser  ${timeOnly(capturedAt)}  ${pageUrl}`, layout.cols)
  };
}

async function captureFrame({ options, panelText, renderer, rendererState, runtime, terminal, frameNumber, lastMessage }) {
  const layout = terminal.layout({
    cols: options.cols,
    rows: options.rows,
    reservedRows: options.reservedRows,
    cell: options.cell
  });

  await runtime.resize(layout.viewportWidth, layout.viewportHeight);
  const capturedAt = new Date();
  const pageUrl = runtime.currentUrl();
  const screenshot = panelText ? Buffer.alloc(0) : await runtime.screenshot();
  const output = panelText
    ? formatTextPanel(panelText, layout)
    : options.display
      ? await renderer.render(screenshot, {
        ...prepareRendererState(renderer, rendererState, terminal),
        cols: layout.cols,
        rows: layout.imageRows,
        viewportWidth: layout.viewportWidth,
        viewportHeight: layout.viewportHeight
      })
      : '';

  return {
    capturedAt,
    footer: fitText(`${lastMessage ? `${lastMessage} | ` : ''}${keySummary()}`, layout.cols),
    frameNumber,
    layout,
    output,
    pageUrl,
    renderer: renderer.name,
    screenshotBytes: screenshot.length,
    status: fitText(`term-browser  ${timeOnly(capturedAt)}  ${pageUrl}`, layout.cols)
  };
}

function formatCaptureSummary(frame) {
  const { layout } = frame;
  const fields = [
    `frame=${frame.frameNumber}`,
    `capturedAt=${frame.capturedAt.toISOString()}`,
    `url=${frame.pageUrl}`,
    `renderer=${frame.renderer}`,
    `viewport=${layout.viewportWidth}x${layout.viewportHeight}`,
    `terminal=${layout.cols}x${layout.rows}`,
    `imageRows=${layout.imageRows}`,
    `cell=${layout.cellWidth}x${layout.cellHeight}`,
    `screenshotBytes=${frame.screenshotBytes}`
  ];
  if (frame.error) fields.push(`error=${JSON.stringify(frame.error)}`);
  return fields.join(' ') + '\n';
}

export function detectRenderer({ env = process.env, tmuxSignals = undefined } = {}) {
  const signals = [
    env.KITTY_WINDOW_ID,
    env.GHOSTTY_RESOURCES_DIR,
    env.TERM_PROGRAM,
    env.TERM
  ];
  if (env.TMUX) {
    signals.push(...(tmuxSignals || detectTmuxRendererSignals()));
  }
  return detectRendererFromSignals(signals);
}

export function detectRendererFromSignals(signals) {
  const text = signals.filter(Boolean).join('\n');
  if (/kitty|ghostty/i.test(text)) return 'kitty';
  if (/iTerm/i.test(text)) return 'iterm2';
  return 'block';
}

function detectTmuxRendererSignals() {
  return [
    tmuxFormat('#{client_termname}'),
    tmuxFormat('#{client_termfeatures}'),
    tmuxEnvironment('KITTY_WINDOW_ID'),
    tmuxEnvironment('GHOSTTY_RESOURCES_DIR'),
    tmuxEnvironment('TERM_PROGRAM')
  ];
}

function tmuxFormat(format) {
  const result = spawnSync('tmux', ['display-message', '-p', format], {
    encoding: 'utf8',
    timeout: 500
  });
  return result.status === 0 ? result.stdout.trim() : '';
}

function tmuxEnvironment(name) {
  const result = spawnSync('tmux', ['show-environment', '-g', name], {
    encoding: 'utf8',
    timeout: 500
  });
  if (result.status !== 0) return '';
  const line = result.stdout.trim();
  return line.startsWith(`${name}=`) ? line.slice(name.length + 1) : '';
}

function detectKittyPassthrough(terminal) {
  return terminal.isTerminalDisplay && process.env.TMUX ? 'tmux' : 'none';
}

function createKittyImageId() {
  return randomInt(1, 0x1000000);
}

function prepareRendererState(renderer, rendererState, terminal) {
  if (renderer.name !== 'kitty') return rendererState;

  const passthrough = detectKittyPassthrough(terminal);
  if (passthrough === 'tmux') {
    const cleanupImageId = rendererState.imageId;
    rendererState.imageId = createKittyImageId();
    return { ...rendererState, cleanupImageId, passthrough };
  }

  if (!rendererState.imageId) {
    rendererState.imageId = createKittyImageId();
  }
  return { ...rendererState, passthrough };
}

function splitCommand(command) {
  const match = command.match(/^(\S+)(?:\s+([\s\S]*))?$/);
  return match ? [match[1], match[2] || ''] : ['', ''];
}

export function parseCommandArgs(source) {
  const args = [];
  let current = '';
  let quote = '';
  let escaping = false;

  for (const char of source) {
    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }
    if (char === '\\') {
      escaping = true;
      continue;
    }
    if (quote) {
      if (char === quote) {
        quote = '';
      } else {
        current += char;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) {
        args.push(current);
        current = '';
      }
      continue;
    }
    current += char;
  }

  if (escaping) current += '\\';
  if (quote) throw new Error(`unterminated ${quote} quote`);
  if (current) args.push(current);
  return args;
}

function parseSnapshotCommand(source) {
  const tokens = parseCommandArgs(source);
  const options = { boxes: false, depth: undefined, target: '' };
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === '--boxes') {
      options.boxes = true;
    } else if (token === '--depth') {
      index += 1;
      options.depth = parseNonNegativeCommandInteger(tokens[index], '--depth');
    } else if (token.startsWith('--depth=')) {
      options.depth = parseNonNegativeCommandInteger(token.slice('--depth='.length), '--depth');
    } else if (!options.target) {
      options.target = token;
    } else {
      throw new Error(`unexpected snapshot argument: ${token}`);
    }
  }
  return options;
}

function parseTargetButtonCommand(source, commandName) {
  const tokens = parseCommandArgs(source);
  if (tokens.length === 0) {
    throw new Error(`usage: ${commandName} <target|x,y|x y> [button]`);
  }
  if (tokens.length >= 2 && isNumericToken(tokens[0]) && isNumericToken(tokens[1])) {
    return {
      button: tokens[2] || 'left',
      target: `${tokens[0]} ${tokens[1]}`
    };
  }
  return {
    button: tokens[1] || 'left',
    target: tokens[0]
  };
}

function parseFillCommand(source) {
  const tokens = parseCommandArgs(source);
  if (tokens.length < 2) {
    throw new Error('usage: fill <target> <text> [--submit]');
  }
  const [target, ...rest] = tokens;
  let submit = false;
  const textTokens = [];
  for (const token of rest) {
    if (token === '--submit') {
      submit = true;
    } else {
      textTokens.push(token);
    }
  }
  const text = textTokens.join(' ');
  if (!text) throw new Error('usage: fill <target> <text> [--submit]');
  return { submit, target, text };
}

function parseMouseWheelCommand(source) {
  const tokens = parseCommandArgs(source);
  if (tokens.length === 1 && /^-?\d+$/.test(tokens[0])) return tokens[0];
  if (tokens.length >= 2 && /^-?\d+$/.test(tokens[1])) return tokens[1];
  throw new Error('usage: mousewheel <dx> <dy>');
}

function requiredSingleArg(source, usageText) {
  const tokens = parseCommandArgs(source);
  if (tokens.length !== 1) throw new Error(`usage: ${usageText}`);
  return tokens[0];
}

function parseNonNegativeCommandInteger(value, optionName) {
  if (!/^[0-9]+$/.test(String(value || ''))) {
    throw new Error(`${optionName} must be a non-negative integer`);
  }
  return Number.parseInt(value, 10);
}

function isNumericToken(value) {
  return /^-?\d+(?:\.\d+)?$/.test(value);
}

export function formatTextPanel(text, layout) {
  const lines = String(text).split('\n');
  const visibleLines = lines.slice(0, layout.imageRows);
  if (lines.length > layout.imageRows && visibleLines.length > 0) {
    visibleLines[visibleLines.length - 1] = '...';
  }
  return visibleLines.map((line) => fitText(line, layout.cols).padEnd(layout.cols, ' ')).join('\n') + '\n';
}

function commandResult(message = '', panelText = '') {
  return {
    message,
    output: panelText || message,
    panelText
  };
}

function commandHelp() {
  return [
    'Commands:',
    '  open/goto <url-or-file>',
    '  snapshot [target] [--depth N] [--boxes]',
    '  click <target|x,y|x y> [button]',
    '  dblclick <target> [button]',
    '  hover <target>',
    '  fill <target> <text> [--submit]',
    '  type <text>',
    '  press <key>',
    '  check/uncheck <target>',
    '  select <target> <value>',
    '  eval <expression-or-function> [target]',
    '  run-code <async page => ...>',
    '  scroll <pixels> / mousewheel <dx> <dy>',
    '  reload / back / forward / quit'
  ].join('\n');
}

function interruptibleDelay(ms, setWake) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      setWake(() => {});
      resolve();
    }, ms);
    setWake(() => {
      clearTimeout(timer);
      setWake(() => {});
      resolve();
    });
  });
}

function fitText(text, width) {
  if (width > 3 && text.length > width) {
    return `${text.slice(0, width - 3)}...`;
  }
  return text;
}

function formatValue(value) {
  if (typeof value === 'string') return value;
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function safeCurrentUrl(runtime) {
  try {
    return runtime.currentUrl();
  } catch {
    return '';
  }
}

function keySummary() {
  return 'q quit | click page | wheel/j/k scroll | o/: command | b/f nav | R reload';
}

function timeOnly(date) {
  return date.toTimeString().slice(0, 8);
}

function browserPointFromMouse(mouse, frame) {
  const { layout } = frame;
  const col = mouse.x - 1;
  const row = mouse.y - 1;

  if (col < 0 || row < 0 || col >= layout.cols || row >= layout.imageRows) {
    return undefined;
  }

  return {
    x: clamp(Math.floor(((col + 0.5) / layout.cols) * layout.viewportWidth), 0, layout.viewportWidth - 1),
    y: clamp(Math.floor(((row + 0.5) / layout.imageRows) * layout.viewportHeight), 0, layout.viewportHeight - 1)
  };
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}
