import process from 'node:process';
import { createBrowserRuntime } from './runtime.js';
import { parseArgs, usage } from './options.js';
import { createRenderer, renderers } from './renderers/index.js';
import { TerminalSession } from './terminal.js';

export async function runCli(argv) {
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
  let renderRequested = false;
  let quitRequested = false;
  let lastMessage = '';
  let interrupted = false;
  let wakeWait = () => {};

  const requestRender = (message = '') => {
    lastMessage = message;
    renderRequested = true;
  };

  const commands = {
    async open(address) {
      if (!address.trim()) {
        lastMessage = 'usage: open <url-or-html-file>';
        renderRequested = true;
        return;
      }
      await runtime.navigate(address);
      requestRender('opened');
    },
    async scroll(value = '600') {
      if (!/^-?\d+$/.test(value.trim())) {
        lastMessage = 'usage: scroll <pixels>';
        renderRequested = true;
        return;
      }
      await runtime.scroll(Number.parseInt(value, 10));
      requestRender(`scrolled ${value.trim()}`);
    },
    async reload() {
      await runtime.reload();
      requestRender('reloaded');
    },
    async back() {
      await runtime.back();
      requestRender('back');
    },
    async forward() {
      await runtime.forward();
      requestRender('forward');
    },
    async js(expression) {
      if (!expression.trim()) {
        lastMessage = 'usage: js <expression>';
        renderRequested = true;
        return;
      }
      const result = await runtime.evaluate(expression);
      lastMessage = fitText(`js: ${formatValue(result)}`, terminal.width || 80);
      renderRequested = true;
    },
    quit() {
      quitRequested = true;
    }
  };

  async function runCommand(source) {
    const command = source.trim();
    if (!command) {
      lastMessage = '';
      return;
    }

    const [name, rest = ''] = splitCommand(command);
    switch (name) {
      case 'q':
      case 'quit':
      case 'exit':
        commands.quit();
        return;
      case 'o':
      case 'open':
      case 'goto':
        await commands.open(rest);
        return;
      case 'scroll':
        await commands.scroll(rest || '600');
        return;
      case 'r':
      case 'redraw':
      case 'refresh':
        requestRender('redraw');
        return;
      case 'reload':
        await commands.reload();
        return;
      case 'back':
        await commands.back();
        return;
      case 'forward':
        await commands.forward();
        return;
      case 'js':
        await commands.js(rest);
        return;
      case 'help':
      case '?':
        lastMessage = keySummary();
        requestRender(lastMessage);
        return;
      default:
        await commands.open(command);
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
        await commands.scroll('600');
        break;
      case 'k':
        await commands.scroll('-600');
        break;
      case 'b':
        await commands.back();
        break;
      case 'f':
        await commands.forward();
        break;
      case '?':
        lastMessage = keySummary();
        requestRender(lastMessage);
        break;
      default:
        break;
    }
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
    terminal.start();

    while (true) {
      renderRequested = false;
      const frame = await captureFrame({ options, renderer, runtime, terminal, frameNumber: rendered + 1, lastMessage });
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
              await handleKey(key);
            } catch (error) {
              lastMessage = fitText(`error: ${errorMessage(error)}`, terminal.width || 80);
              renderRequested = true;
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
    terminal.stop();
    await runtime.close();
    if (interrupted) {
      process.exitCode = 130;
    }
  }
}

async function captureFrame({ options, renderer, runtime, terminal, frameNumber, lastMessage }) {
  const layout = terminal.layout({
    cols: options.cols,
    rows: options.rows,
    reservedRows: options.reservedRows,
    cell: options.cell
  });

  await runtime.resize(layout.viewportWidth, layout.viewportHeight);
  const screenshot = await runtime.screenshot();
  const capturedAt = new Date();
  const pageUrl = runtime.currentUrl();
  const output = options.display
    ? await renderer.render(screenshot, {
        cols: layout.cols,
        rows: layout.imageRows,
        viewportWidth: layout.viewportWidth,
        viewportHeight: layout.viewportHeight
      })
    : '';

  return {
    capturedAt,
    footer: fitText(`${keySummary()}${lastMessage ? ` | ${lastMessage}` : ''}`, layout.cols),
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
  return [
    `frame=${frame.frameNumber}`,
    `capturedAt=${frame.capturedAt.toISOString()}`,
    `url=${frame.pageUrl}`,
    `renderer=${frame.renderer}`,
    `viewport=${layout.viewportWidth}x${layout.viewportHeight}`,
    `terminal=${layout.cols}x${layout.rows}`,
    `imageRows=${layout.imageRows}`,
    `cell=${layout.cellWidth}x${layout.cellHeight}`,
    `screenshotBytes=${frame.screenshotBytes}`
  ].join(' ') + '\n';
}

function detectRenderer() {
  const termProgram = process.env.TERM_PROGRAM || '';
  const term = process.env.TERM || '';
  if (process.env.KITTY_WINDOW_ID || /kitty/i.test(term)) return 'kitty';
  if (/iTerm/i.test(termProgram)) return 'iterm2';
  return 'block';
}

function splitCommand(command) {
  const match = command.match(/^(\S+)(?:\s+([\s\S]*))?$/);
  return match ? [match[1], match[2] || ''] : ['', ''];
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

function keySummary() {
  return 'q quit | o open | : command | j/k scroll | b/f nav | R reload';
}

function timeOnly(date) {
  return date.toTimeString().slice(0, 8);
}
