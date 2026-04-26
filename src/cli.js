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

const FOOTER_MESSAGE_TTL_MS = 2500;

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
  let inputMode = false;
  let addressEdit = undefined;
  let lastMessage = '';
  let panelText = '';
  let interrupted = false;
  let controlServer = undefined;
  let controlQueue = Promise.resolve();
  let messageClearTimer = undefined;
  let lastMessageExpiresAt = 0;
  let wakeWait = () => {};

  const setFooterMessage = (message = '') => {
    if (messageClearTimer) {
      clearTimeout(messageClearTimer);
      messageClearTimer = undefined;
    }
    lastMessage = message;
    lastMessageExpiresAt = 0;

    if (!message) return;

    lastMessageExpiresAt = Date.now() + FOOTER_MESSAGE_TTL_MS;
    messageClearTimer = setTimeout(() => {
      if (lastMessage && Date.now() >= lastMessageExpiresAt) {
        lastMessage = '';
        renderRequested = true;
        wakeWait();
      }
    }, FOOTER_MESSAGE_TTL_MS);
  };

  const requestRender = (message = '', panel = '', { keepMessage = false } = {}) => {
    if (!keepMessage) {
      setFooterMessage(message);
    }
    panelText = panel;
    renderRequested = true;
    wakeWait();
    return commandResult(message, panel);
  };

  const requestQuietRender = (message = '') => requestRender(message, '', { keepMessage: true });

  const commands = {
    async open(address) {
      if (!address.trim()) {
        return requestRender('usage: open <url-or-html-file>');
      }
      await runtime.navigate(address);
      return requestQuietRender('opened');
    },
    async scroll(value = '600') {
      if (!/^-?\d+$/.test(value.trim())) {
        return requestRender('usage: scroll <pixels>');
      }
      await runtime.scroll(Number.parseInt(value, 10));
      const message = `scrolled ${value.trim()}`;
      return requestQuietRender(message);
    },
    async scrollBy(deltaX, deltaY, { message = 'scrolled' } = {}) {
      await runtime.scrollBy(deltaX, deltaY);
      return requestQuietRender(message);
    },
    async scrollTo(position) {
      await runtime.scrollTo(position);
      const message = position === 'top' ? 'top' : 'bottom';
      return requestQuietRender(message);
    },
    async mousewheel(args) {
      const { deltaX, deltaY } = parseMouseWheelCommand(args);
      await runtime.scrollBy(deltaX, deltaY);
      return requestQuietRender(`scrolled ${deltaX},${deltaY}`);
    },
    async reload() {
      await runtime.reload();
      return requestQuietRender('reloaded');
    },
    async back() {
      await runtime.back();
      return requestQuietRender('back');
    },
    async forward() {
      await runtime.forward();
      return requestQuietRender('forward');
    },
    async snapshot(args) {
      const snapshotOptions = parseSnapshotCommand(args);
      const text = await runtime.snapshot(snapshotOptions);
      return requestRender('snapshot', text);
    },
    async click(args) {
      const { button, target } = parseTargetButtonCommand(args, 'click');
      await runtime.clickTarget(target, button);
      return requestQuietRender(`clicked ${target}`);
    },
    async dblclick(args) {
      const { button, target } = parseTargetButtonCommand(args, 'dblclick');
      await runtime.dblclickTarget(target, button);
      return requestQuietRender(`dblclicked ${target}`);
    },
    async hover(args) {
      const target = requiredSingleArg(args, 'hover <target>');
      await runtime.hoverTarget(target);
      return requestQuietRender(`hovered ${target}`);
    },
    async fill(args) {
      const { submit, target, text } = parseFillCommand(args);
      await runtime.fillTarget(target, text, { submit });
      return requestQuietRender(`filled ${target}`);
    },
    async type(args) {
      const text = parseCommandArgs(args).join(' ');
      if (!text) {
        return requestRender('usage: type <text>');
      }
      await runtime.typeText(text);
      return requestQuietRender('typed');
    },
    async press(args) {
      const key = requiredSingleArg(args, 'press <key>');
      await runtime.press(key);
      return requestQuietRender(`pressed ${key}`);
    },
    async check(args) {
      const target = requiredSingleArg(args, 'check <target>');
      await runtime.checkTarget(target);
      return requestQuietRender(`checked ${target}`);
    },
    async uncheck(args) {
      const target = requiredSingleArg(args, 'uncheck <target>');
      await runtime.uncheckTarget(target);
      return requestQuietRender(`unchecked ${target}`);
    },
    async select(args) {
      const tokens = parseCommandArgs(args);
      if (tokens.length < 2) {
        return requestRender('usage: select <target> <value>');
      }
      await runtime.selectTarget(tokens[0], tokens.slice(1).join(' '));
      return requestQuietRender(`selected ${tokens[0]}`);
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
      setFooterMessage('');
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
        return await commands.mousewheel(rest);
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
    if (key === '\u0003') {
      quitRequested = true;
      return;
    }

    if (addressEdit) {
      await handleAddressEditKey(key);
      return;
    }

    if (inputMode) {
      await handleInputModeKey(key);
      return;
    }

    const passThroughKey = browserKeyForTerminalInput(key);
    if (passThroughKey && NORMAL_MODE_PASS_THROUGH_KEYS.has(passThroughKey)) {
      await commands.press(passThroughKey);
      return;
    }

    switch (key) {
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
        startAddressEdit(runtime.currentUrl());
        break;
      }
      case ':': {
        const command = await terminal.prompt(':');
        await runCommand(command);
        break;
      }
      case 'i':
        inputMode = true;
        setFooterMessage('');
        requestRender('', '', { keepMessage: true });
        break;
      case 'g':
        await commands.scrollTo('top');
        break;
      case 'G':
        await commands.scrollTo('bottom');
        break;
      case 'j':
        await commands.scroll(String(options.keyScrollPixels));
        break;
      case 'k':
        await commands.scroll(String(-options.keyScrollPixels));
        break;
      case 'h':
        await commands.scrollBy(-options.keyScrollPixels, 0, { message: `scrolled -${options.keyScrollPixels},0` });
        break;
      case 'l':
        await commands.scrollBy(options.keyScrollPixels, 0, { message: `scrolled ${options.keyScrollPixels},0` });
        break;
      case '\u0006':
        await commands.scroll(String(halfScreenPixels()));
        break;
      case '\u0002':
        await commands.scroll(String(-halfScreenPixels()));
        break;
      case '\u000f':
        await commands.back();
        break;
      case '\u000c':
        await commands.forward();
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

  async function handleInputModeKey(key) {
    const passThroughKey = browserKeyForTerminalInput(key);
    if (passThroughKey) {
      await commands.press(passThroughKey);
      if (passThroughKey === 'Escape') {
        inputMode = false;
        setFooterMessage('');
        requestRender('', '', { keepMessage: true });
      }
      return;
    }

    if (isTextInputKey(key)) {
      await runtime.typeText(key);
      requestRender('', '', { keepMessage: true });
    }
  }

  async function handleAddressEditKey(key) {
    const browserKey = browserKeyForTerminalInput(key);
    switch (browserKey) {
      case 'Enter': {
        const address = addressEdit.text.trim();
        addressEdit = undefined;
        if (address) {
          await commands.open(address);
        } else {
          requestRender('', '', { keepMessage: true });
        }
        return;
      }
      case 'Escape':
        addressEdit = undefined;
        requestRender('', '', { keepMessage: true });
        return;
      case 'Backspace':
        if (addressEdit.cursor > 0) {
          addressEdit.text = addressEdit.text.slice(0, addressEdit.cursor - 1) + addressEdit.text.slice(addressEdit.cursor);
          addressEdit.cursor -= 1;
        }
        requestRender('', '', { keepMessage: true });
        return;
      case 'Delete':
        if (addressEdit.cursor < addressEdit.text.length) {
          addressEdit.text = addressEdit.text.slice(0, addressEdit.cursor) + addressEdit.text.slice(addressEdit.cursor + 1);
        }
        requestRender('', '', { keepMessage: true });
        return;
      case 'ArrowLeft':
        addressEdit.cursor = Math.max(0, addressEdit.cursor - 1);
        requestRender('', '', { keepMessage: true });
        return;
      case 'ArrowRight':
        addressEdit.cursor = Math.min(addressEdit.text.length, addressEdit.cursor + 1);
        requestRender('', '', { keepMessage: true });
        return;
      case 'Home':
        addressEdit.cursor = 0;
        requestRender('', '', { keepMessage: true });
        return;
      case 'End':
        addressEdit.cursor = addressEdit.text.length;
        requestRender('', '', { keepMessage: true });
        return;
      default:
        break;
    }

    if (key === '\u0001') {
      addressEdit.cursor = 0;
      requestRender('', '', { keepMessage: true });
      return;
    }
    if (key === '\u0005') {
      addressEdit.cursor = addressEdit.text.length;
      requestRender('', '', { keepMessage: true });
      return;
    }
    if (key === '\u0015') {
      addressEdit.text = '';
      addressEdit.cursor = 0;
      requestRender('', '', { keepMessage: true });
      return;
    }

    if (isTextInputKey(key)) {
      addressEdit.text = addressEdit.text.slice(0, addressEdit.cursor) + key + addressEdit.text.slice(addressEdit.cursor);
      addressEdit.cursor += key.length;
      requestRender('', '', { keepMessage: true });
    }
  }

  function halfScreenPixels() {
    return Math.max(1, Math.round((lastFrame?.layout.viewportHeight || options.keyScrollPixels * 2) / 2));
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

    const headerAction = headerActionFromMouse(mouse, lastFrame);
    if (headerAction) {
      await handleHeaderAction(headerAction);
      return;
    }

    const point = browserPointFromMouse(mouse, lastFrame);
    if (!point) return;

    await runtime.click(point.x, point.y);
    requestRender('', '', { keepMessage: true });
  }

  async function handleHeaderAction(action) {
    switch (action) {
      case 'back':
        await commands.back();
        break;
      case 'forward':
        await commands.forward();
        break;
      case 'address':
        startAddressEdit(runtime.currentUrl());
        break;
      default:
        break;
    }
  }

  function startAddressEdit(initialText = '') {
    const text = initialText || '';
    addressEdit = { cursor: text.length, text };
    setFooterMessage('');
    requestRender('', '', { keepMessage: true });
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
      let skipRender = false;
      try {
        frame = await captureFrame({ addressEdit, inputMode, options, panelText, renderer, rendererState, runtime, terminal, frameNumber: rendered + 1, lastMessage });
      } catch (error) {
        if (lastFrame && isTransientCaptureError(error)) {
          skipRender = true;
          frame = lastFrame;
        } else {
          const message = fitText(`error: ${errorMessage(error)}`, terminal.width || options.cols || 80);
          setFooterMessage(message);
          panelText = '';
          frame = captureErrorFrame({ addressEdit, error, inputMode, options, renderer, runtime, terminal, frameNumber: rendered + 1, lastMessage });
        }
      }

      if (!skipRender) {
        lastFrame = frame;
        rendered += 1;

        if (!options.display) {
          process.stdout.write(formatCaptureSummary(frame));
        } else if (terminal.isTerminalDisplay) {
          terminal.render(frame.output, frame.header, frame.footer, frame.layout);
        } else {
          process.stdout.write(frame.output);
          if (!frame.output.endsWith('\n')) process.stdout.write('\n');
        }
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
    if (messageClearTimer) {
      clearTimeout(messageClearTimer);
      messageClearTimer = undefined;
    }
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

function captureErrorFrame({ addressEdit, error, inputMode, options, renderer, runtime, terminal, frameNumber, lastMessage }) {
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
    footer: formatFooter({ addressEditing: Boolean(addressEdit), inputMode, message: lastMessage, width: layout.cols }),
    frameNumber,
    header: formatHeader({ addressEdit, pageUrl, width: layout.cols }),
    layout,
    output,
    pageUrl,
    renderer: renderer.name,
    screenshotBytes: 0,
    status: fitText(`term-browser  ${timeOnly(capturedAt)}  ${pageUrl}`, layout.cols)
  };
}

async function captureFrame({ addressEdit, inputMode, options, panelText, renderer, rendererState, runtime, terminal, frameNumber, lastMessage }) {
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
    footer: formatFooter({ addressEditing: Boolean(addressEdit), inputMode, message: lastMessage, width: layout.cols }),
    frameNumber,
    header: formatHeader({ addressEdit, pageUrl, width: layout.cols }),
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
  if (tokens.length === 1 && /^-?\d+$/.test(tokens[0])) {
    return { deltaX: 0, deltaY: Number.parseInt(tokens[0], 10) };
  }
  if (tokens.length >= 2 && /^-?\d+$/.test(tokens[0]) && /^-?\d+$/.test(tokens[1])) {
    return {
      deltaX: Number.parseInt(tokens[0], 10),
      deltaY: Number.parseInt(tokens[1], 10)
    };
  }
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
    'Keys:',
    '  header < / >             go back/forward',
    '  header address           edit the current address',
    '  i                         input mode (Esc sends Escape and returns)',
    '  j/k/h/l                   scroll down/up/left/right',
    '  g/G                       scroll to top/bottom',
    '  Ctrl-f / Ctrl-b           scroll down/up by half a screen',
    '  Ctrl-o / Ctrl-l           go back/forward',
    '  Enter/Space/Esc/Backspace/Delete pass through to the page',
    '  o / :                     edit address / command prompt',
    '  b/f                       go back/forward',
    '  r/R                       redraw/reload',
    '  q                         quit',
    '',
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

export function isTransientCaptureError(error) {
  const message = errorMessage(error);
  return [
    'Execution context was destroyed',
    'Cannot find context with specified id',
    'Inspected target navigated or closed',
    'Navigation failed because page was closed',
    'page.evaluate: Target page, context or browser has been closed',
    'page.screenshot: Target page, context or browser has been closed',
    'Protocol error (Page.captureScreenshot)'
  ].some((part) => message.includes(part));
}

function safeCurrentUrl(runtime) {
  try {
    return runtime.currentUrl();
  } catch {
    return '';
  }
}

const NORMAL_MODE_PASS_THROUGH_KEYS = new Set(['Enter', 'Space', 'Escape', 'Backspace', 'Delete']);

export function browserKeyForTerminalInput(key) {
  switch (key) {
    case '\r':
    case '\n':
      return 'Enter';
    case ' ':
      return 'Space';
    case '\x1b':
    case 'Escape':
      return 'Escape';
    case '\b':
    case '\x7f':
    case 'Backspace':
      return 'Backspace';
    case 'Delete':
      return 'Delete';
    case '\t':
    case 'Tab':
      return 'Tab';
    case 'ArrowUp':
    case 'ArrowDown':
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'Home':
    case 'End':
    case 'PageUp':
    case 'PageDown':
      return key;
    default:
      return '';
  }
}

export function isTextInputKey(key) {
  return typeof key === 'string' && key.length === 1 && key >= ' ' && key !== '\x7f';
}

const RESET = '\x1b[0m';
const STYLE = {
  address: '\x1b[48;5;236m\x1b[38;5;252m',
  addressEditing: '\x1b[48;5;238m\x1b[38;5;255m',
  addressCursor: '\x1b[48;5;250m\x1b[38;5;16m',
  button: '\x1b[48;5;24m\x1b[38;5;255m',
  footer: '\x1b[48;5;235m\x1b[38;5;250m',
  footerMessage: '\x1b[48;5;235m\x1b[38;5;228m',
  inputMode: '\x1b[48;5;136m\x1b[38;5;16m',
  normalMode: '\x1b[48;5;28m\x1b[38;5;255m',
  spacer: '\x1b[48;5;235m\x1b[38;5;250m'
};

const HEADER_BACK = { end: 3, start: 0 };
const HEADER_FORWARD = { end: 7, start: 4 };
const HEADER_ADDRESS_START = 8;

function keyGuide({ addressEditing = false, inputMode = false } = {}) {
  if (addressEditing) {
    return 'edit address | Enter open | Esc cancel | arrows move | C-u clear';
  }
  if (inputMode) {
    return 'type page | Esc pass+normal | Enter/Space/Backspace/Delete pass';
  }
  return 'i input | j/k/h/l scroll | g/G top/bottom | C-f/C-b half | C-o/C-l nav | o/: cmd | q quit';
}

export function formatHeader({ addressEdit = undefined, pageUrl = '', width }) {
  const cols = Math.max(0, width);
  if (cols === 0) return '';

  let output = '';
  output += styledSegment(' < ', Math.min(3, cols), STYLE.button);
  output += styledSegment(' ', clamp(cols - outputVisibleWidth(output), 0, 1), STYLE.spacer);
  output += styledSegment(' > ', clamp(cols - outputVisibleWidth(output), 0, 3), STYLE.button);
  output += styledSegment(' ', clamp(cols - outputVisibleWidth(output), 0, 1), STYLE.spacer);

  const addressWidth = cols - outputVisibleWidth(output);
  if (addressWidth > 0) {
    output += addressEdit
      ? formatEditableAddress(addressEdit, addressWidth)
      : styledSegment(` ${pageUrl || 'about:blank'}`, addressWidth, STYLE.address);
  }
  return output;
}

function formatEditableAddress(addressEdit, width) {
  if (width <= 0) return '';
  const cursor = clamp(addressEdit.cursor, 0, addressEdit.text.length);
  const text = ` ${addressEdit.text}`;
  const cursorIndex = cursor + 1;
  const visibleStart = Math.max(0, cursorIndex - width + 1);
  const visibleText = text.slice(visibleStart, visibleStart + width);
  const localCursor = clamp(cursorIndex - visibleStart, 0, Math.max(0, width - 1));
  const before = visibleText.slice(0, localCursor).padEnd(localCursor, ' ');
  const cursorChar = visibleText[localCursor] || ' ';
  const after = visibleText.slice(localCursor + 1);
  const tailWidth = Math.max(0, width - before.length - 1);
  return `${STYLE.addressEditing}${before}${RESET}${STYLE.addressCursor}${cursorChar}${RESET}${STYLE.addressEditing}${after.padEnd(tailWidth, ' ')}${RESET}`;
}

function formatFooter({ addressEditing = false, inputMode = false, message = '', width }) {
  const cols = Math.max(0, width);
  if (cols === 0) return '';

  const mode = addressEditing ? 'ADDRESS' : inputMode ? 'INPUT' : 'NORMAL';
  const modeText = `[${mode}]`;
  const body = message || keyGuide({ addressEditing, inputMode });
  const bodyStyle = message ? STYLE.footerMessage : STYLE.footer;
  const modeStyle = addressEditing ? STYLE.addressCursor : inputMode ? STYLE.inputMode : STYLE.normalMode;
  const modeWidth = Math.min(modeText.length, cols);
  let output = styledSegment(modeText, modeWidth, modeStyle);
  const restWidth = cols - outputVisibleWidth(output);
  if (restWidth > 0) {
    output += styledSegment(` ${body}`, restWidth, bodyStyle);
  }
  return output;
}

function styledSegment(text, width, style) {
  if (width <= 0) return '';
  return `${style}${clipText(text, width).padEnd(width, ' ')}${RESET}`;
}

function outputVisibleWidth(text) {
  return text.replace(/\x1b\[[0-9;]*m/g, '').length;
}

function clipText(text, width) {
  if (width <= 0) return '';
  if (text.length <= width) return text;
  if (width > 3) return `${text.slice(0, width - 3)}...`;
  return text.slice(0, width);
}

function timeOnly(date) {
  return date.toTimeString().slice(0, 8);
}

export function headerActionFromMouse(mouse, frame) {
  const { layout } = frame;
  if ((layout.headerRows || 0) < 1 || mouse.y !== 1) return '';
  const col = mouse.x - 1;
  if (col < 0 || col >= layout.cols) return '';
  if (col >= HEADER_BACK.start && col < HEADER_BACK.end) return 'back';
  if (col >= HEADER_FORWARD.start && col < HEADER_FORWARD.end) return 'forward';
  if (col >= HEADER_ADDRESS_START && col < layout.cols) return 'address';
  return '';
}

export function browserPointFromMouse(mouse, frame) {
  const { layout } = frame;
  const col = mouse.x - 1;
  const row = mouse.y - 1 - (layout.imageTop || 0);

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
