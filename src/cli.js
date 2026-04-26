import process from 'node:process';
import {
  formatZoom,
  parseCommandArgs,
  parseFillCommand,
  parseMouseWheelCommand,
  parseSnapshotCommand,
  parseTargetButtonCommand,
  parseZoomCommand,
  requiredSingleArg,
  splitCommand
} from './browser-command-parser.js';
import {
  controlCommandFromArgs,
  controlUsage,
  createControlServer,
  parseControlArgs,
  sendControlCommand
} from './control-socket.js';
import {
  captureErrorFrame,
  captureFrame,
  formatCaptureSummary,
  isTransientCaptureError,
  safeCurrentUrl,
  staleLoadingFrame
} from './browser-frame-capture.js';
import {
  browserKeyForTerminalInput,
  isTextInputKey,
  NORMAL_MODE_PASS_THROUGH_KEYS
} from './terminal-keymap.js';
import { runInstallCli } from './browser-install.js';
import { createBrowserRuntime } from './browser-runtime.js';
import { parseArgs, usage } from './cli-options.js';
import { detectKittyPassthrough, detectRenderer } from './terminal-renderer-detect.js';
import { createRenderer, renderers } from './renderers/index.js';
import { TerminalSession } from './terminal-session.js';
import { browserPointFromMouse, formatHeader, headerActionFromMouse } from './terminal-chrome.js';
import { errorMessage, fitText, formatValue } from './utils.js';

export { parseCommandArgs } from './browser-command-parser.js';
export { isTransientCaptureError } from './browser-frame-capture.js';
export { browserKeyForTerminalInput, isTextInputKey } from './terminal-keymap.js';
export { detectRenderer, detectRendererFromSignals } from './terminal-renderer-detect.js';
export { browserPointFromMouse, formatHeader, formatTextPanel, headerActionFromMouse } from './terminal-chrome.js';

/**
 * @typedef {'auto' | 'kitty' | 'iterm2' | 'block' | 'sixel'} RendererOption
 * @typedef {'kitty' | 'iterm2' | 'block'} RendererName
 * @typedef {'none' | 'tmux'} KittyPassthrough
 * @typedef {'top' | 'bottom'} ScrollPosition
 * @typedef {'back' | 'forward' | 'address' | ''} HeaderAction
 *
 * @typedef {object} CellOption
 * @property {'auto' | 'fixed'} mode
 * @property {number} width
 * @property {number} height
 *
 * @typedef {object} CliOptions
 * @property {boolean | 'auto'} altScreen
 * @property {string} browserChannel
 * @property {Record<string, unknown>} browserLaunchOptions
 * @property {string} browserPath
 * @property {CellOption} cell
 * @property {boolean} clearEachFrame
 * @property {boolean | 'auto'} console
 * @property {string} controlSocket
 * @property {number | undefined} cols
 * @property {number} deviceScaleFactor
 * @property {boolean} display
 * @property {number} frames
 * @property {boolean} headless
 * @property {boolean} help
 * @property {number} intervalMs
 * @property {number} keyScrollPixels
 * @property {string} locale
 * @property {string} playwrightPackage
 * @property {string} profileDir
 * @property {RendererOption} renderer
 * @property {number} reservedRows
 * @property {number | undefined} rows
 * @property {string} sessionName
 * @property {string} target
 * @property {string} timezone
 * @property {number} wheelScrollPixels
 *
 * @typedef {object} TerminalLayout
 * @property {number} cellHeight
 * @property {number} cellPixelRatio
 * @property {number} cellWidth
 * @property {number} cols
 * @property {number} footerRows
 * @property {number} headerRows
 * @property {number} imageTop
 * @property {number} imageRows
 * @property {number} rows
 * @property {number} viewportHeight
 * @property {number} viewportWidth
 *
 * @typedef {object} AddressEdit
 * @property {number} cursor
 * @property {string} text
 *
 * @typedef {object} RendererState
 * @property {number | undefined} [cleanupImageId]
 * @property {number | undefined} [imageId]
 * @property {KittyPassthrough | undefined} [passthrough]
 * @property {number | undefined} [placementId]
 *
 * @typedef {object} Renderer
 * @property {RendererName} name
 * @property {(pngBuffer: Buffer, options?: object) => Promise<string>} render
 * @property {((state?: RendererState) => string) | undefined} [cleanup]
 *
 * @typedef {object} CommandResult
 * @property {string} message
 * @property {string} output
 * @property {string} panelText
 *
 * @typedef {object} ControlServer
 * @property {string} path
 * @property {() => Promise<void>} close
 *
 * @typedef {object} BrowserRuntime
 * @property {() => Promise<void>} start
 * @property {(address: string) => Promise<void>} navigate
 * @property {(width: number, height: number) => Promise<void>} resize
 * @property {() => Promise<Buffer>} screenshot
 * @property {() => Promise<boolean>} isLoading
 * @property {(delta: number) => Promise<number>} zoomBy
 * @property {() => Promise<number>} resetZoom
 * @property {(value: number) => Promise<number>} setZoom
 * @property {(deltaY: number) => Promise<void>} scroll
 * @property {(deltaX: number, deltaY: number) => Promise<void>} scrollBy
 * @property {(position: ScrollPosition) => Promise<void>} scrollTo
 * @property {(x: number, y: number) => Promise<void>} click
 * @property {(target: string, button?: string) => Promise<void>} clickTarget
 * @property {(target: string, button?: string) => Promise<void>} dblclickTarget
 * @property {(target: string) => Promise<void>} hoverTarget
 * @property {(target: string, text: string, options?: { submit?: boolean }) => Promise<void>} fillTarget
 * @property {(text: string) => Promise<void>} typeText
 * @property {(key: string) => Promise<void>} press
 * @property {(target: string) => Promise<void>} checkTarget
 * @property {(target: string) => Promise<void>} uncheckTarget
 * @property {(target: string, value: string) => Promise<void>} selectTarget
 * @property {(expression: string, target?: string) => Promise<unknown>} evaluateTarget
 * @property {(source: string) => Promise<unknown>} runCode
 * @property {(options?: SnapshotCommand) => Promise<string>} snapshot
 * @property {() => Promise<void>} reload
 * @property {() => Promise<void>} back
 * @property {() => Promise<void>} forward
 * @property {(expression: string) => Promise<unknown>} evaluate
 * @property {() => string} currentUrl
 * @property {() => Promise<void>} close
 *
 * @typedef {object} BrowserFrame
 * @property {Date} capturedAt
 * @property {string | undefined} [error]
 * @property {string} footer
 * @property {number} frameNumber
 * @property {string} header
 * @property {TerminalLayout} layout
 * @property {boolean} loading
 * @property {string} output
 * @property {string} pageUrl
 * @property {RendererName} renderer
 * @property {number} screenshotBytes
 * @property {string} status
 *
 * @typedef {object} MouseInput
 * @property {'mouse'} type
 * @property {'press' | 'release' | 'drag' | 'wheel'} action
 * @property {string} button
 * @property {number | undefined} [rawButton]
 * @property {number} x
 * @property {number} y
 *
 * @typedef {string | MouseInput} TerminalInput
 *
 * @typedef {object} BrowserPoint
 * @property {number} x
 * @property {number} y
 *
 * @typedef {object} TerminalCellPoint
 * @property {number} x
 * @property {number} y
 *
 * @typedef {object} TextPanelLayout
 * @property {number} cols
 * @property {number} imageRows
 *
 * @typedef {object} MouseFrame
 * @property {Pick<TerminalLayout, 'cols' | 'headerRows' | 'imageRows' | 'imageTop' | 'viewportHeight' | 'viewportWidth'>} layout
 *
 * @typedef {object} SnapshotCommand
 * @property {boolean} boxes
 * @property {number | undefined} depth
 * @property {string} target
 *
 * @typedef {object} TargetButtonCommand
 * @property {string} button
 * @property {string} target
 *
 * @typedef {object} FillCommand
 * @property {boolean} submit
 * @property {string} target
 * @property {string} text
 *
 * @typedef {object} MouseWheelCommand
 * @property {number} deltaX
 * @property {number} deltaY
 */

const FOOTER_MESSAGE_TTL_MS = 2500;
const HEADER_REDRAW_INTERVAL_MS = 150;

/**
 * @param {string[]} argv
 * @returns {Promise<void>}
 */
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

/**
 * @param {string[]} argv
 * @returns {Promise<void>}
 */
export async function runCli(argv) {
  if (argv[0] === 'install') {
    const exitCode = await runInstallCli(argv.slice(1));
    if (exitCode) process.exitCode = exitCode;
    return;
  }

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

  const renderer = /** @type {Renderer} */ (createRenderer(rendererName));
  /** @type {RendererState} */
  const rendererState = renderer.name === 'kitty' ? { placementId: 1 } : {};
  /** @type {BrowserRuntime} */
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
  /** @type {BrowserFrame | undefined} */
  let lastFrame = undefined;
  let renderRequested = false;
  let quitRequested = false;
  let inputMode = false;
  /** @type {AddressEdit | undefined} */
  let addressEdit = undefined;
  let lastMessage = '';
  let panelText = '';
  let interrupted = false;
  /** @type {ControlServer | undefined} */
  let controlServer = undefined;
  /** @type {Promise<unknown>} */
  let controlQueue = Promise.resolve();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let messageClearTimer = undefined;
  let lastMessageExpiresAt = 0;
  let wakeWait = () => {};
  let headerRedrawTick = 0;

  /**
   * @param {string} [message]
   * @returns {void}
   */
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

  /**
   * @param {string} [message]
   * @param {string} [panel]
   * @param {{ keepMessage?: boolean }} [options]
   * @returns {CommandResult}
   */
  const requestRender = (message = '', panel = '', { keepMessage = false } = {}) => {
    if (!keepMessage) {
      setFooterMessage(message);
    }
    panelText = panel;
    renderRequested = true;
    wakeWait();
    return commandResult(message, panel);
  };

  /** @param {string} [message] */
  const requestQuietRender = (message = '') => requestRender(message, '', { keepMessage: true });

  /**
   * @param {{ forceLoading?: boolean }} [options]
   * @returns {boolean}
   */
  const renderHeaderOnly = ({ forceLoading = undefined } = {}) => {
    if (!lastFrame || !terminal.isTerminalDisplay) return false;
    const loading = forceLoading ?? Boolean(lastFrame.loading);
    if (!addressEdit && !loading) return false;

    headerRedrawTick += 1;
    const pageUrl = safeCurrentUrl(runtime) || lastFrame.pageUrl;
    const header = formatHeader({
      addressEdit,
      frameNumber: lastFrame.frameNumber + headerRedrawTick,
      loading,
      pageUrl,
      width: lastFrame.layout.cols
    });
    terminal.renderHeader(header, lastFrame.layout);
    lastFrame = {
      ...lastFrame,
      header,
      loading,
      pageUrl
    };
    return true;
  };

  /** @returns {void} */
  const requestHeaderRender = () => {
    if (renderHeaderOnly()) return;
    requestRender('', '', { keepMessage: true });
  };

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
    async zoom(value) {
      const zoom = parseZoomCommand(value);
      const nextZoom = await runtime.setZoom(zoom);
      return requestQuietRender(`zoom ${formatZoom(nextZoom)}`);
    },
    async zoomBy(delta) {
      const nextZoom = await runtime.zoomBy(delta);
      return requestQuietRender(`zoom ${formatZoom(nextZoom)}`);
    },
    async resetZoom() {
      const nextZoom = await runtime.resetZoom();
      return requestQuietRender(`zoom ${formatZoom(nextZoom)}`);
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

  /**
   * @param {string} label
   * @param {unknown} result
   * @returns {CommandResult}
   */
  function showCommandResult(label, result) {
    const text = `${label}: ${formatValue(result)}`;
    if (text.includes('\n') || text.length > (terminal.width || 80)) {
      return requestRender(label, text);
    }
    return requestRender(text);
  }

  /**
   * @param {string} source
   * @returns {Promise<CommandResult & { url: string }>}
   */
  function enqueueControlCommand(source) {
    const run = async () => ({
      ...(await runCommand(source)),
      url: runtime.currentUrl()
    });
    const next = controlQueue.then(run, run);
    controlQueue = next.catch(() => {});
    return next;
  }

  /**
   * @param {string} source
   * @returns {Promise<CommandResult>}
   */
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
      case 'zoom':
        return await commands.zoom(rest || '1');
      case 'reset-zoom':
        return await commands.resetZoom();
      case 'js':
        return await commands.js(rest);
      case 'help':
      case '?':
        return requestRender('help', commandHelp());
      default:
        return await commands.open(command);
    }
  }

  /**
   * @param {string} key
   * @returns {Promise<void>}
   */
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
      case '<':
        await commands.back();
        break;
      case '>':
        await commands.forward();
        break;
      case '+':
      case '=':
        await commands.zoomBy(0.1);
        break;
      case '-':
        await commands.zoomBy(-0.1);
        break;
      case '0':
      case '\u0000':
        await commands.resetZoom();
        break;
      case '?':
        requestRender('help', commandHelp());
        break;
      default:
        break;
    }
  }

  /**
   * @param {string} key
   * @returns {Promise<void>}
   */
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

  /**
   * @param {string} key
   * @returns {Promise<void>}
   */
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
        requestHeaderRender();
        return;
      case 'Delete':
        if (addressEdit.cursor < addressEdit.text.length) {
          addressEdit.text = addressEdit.text.slice(0, addressEdit.cursor) + addressEdit.text.slice(addressEdit.cursor + 1);
        }
        requestHeaderRender();
        return;
      case 'ArrowLeft':
        addressEdit.cursor = Math.max(0, addressEdit.cursor - 1);
        requestHeaderRender();
        return;
      case 'ArrowRight':
        addressEdit.cursor = Math.min(addressEdit.text.length, addressEdit.cursor + 1);
        requestHeaderRender();
        return;
      case 'Home':
        addressEdit.cursor = 0;
        requestHeaderRender();
        return;
      case 'End':
        addressEdit.cursor = addressEdit.text.length;
        requestHeaderRender();
        return;
      default:
        break;
    }

    if (key === '\u0001') {
      addressEdit.cursor = 0;
      requestHeaderRender();
      return;
    }
    if (key === '\u0005') {
      addressEdit.cursor = addressEdit.text.length;
      requestHeaderRender();
      return;
    }
    if (key === '\u0015') {
      addressEdit.text = '';
      addressEdit.cursor = 0;
      requestHeaderRender();
      return;
    }

    if (isTextInputKey(key)) {
      addressEdit.text = addressEdit.text.slice(0, addressEdit.cursor) + key + addressEdit.text.slice(addressEdit.cursor);
      addressEdit.cursor += key.length;
      requestHeaderRender();
    }
  }

  /** @returns {number} */
  function halfScreenPixels() {
    return Math.max(1, Math.round((lastFrame?.layout.viewportHeight || options.keyScrollPixels * 2) / 2));
  }

  /**
   * @param {TerminalInput} input
   * @returns {Promise<void>}
   */
  async function handleInput(input) {
    if (input && typeof input === 'object' && input.type === 'mouse') {
      await handleMouse(input);
      return;
    }
    await handleKey(/** @type {string} */ (input));
  }

  /**
   * @param {MouseInput} mouse
   * @returns {Promise<void>}
   */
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

  /**
   * @param {HeaderAction} action
   * @returns {Promise<void>}
   */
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

  /**
   * @param {string} [initialText]
   * @returns {void}
   */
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
      sessionName: options.sessionName,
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
          frame = staleLoadingFrame({
            addressEdit,
            frameNumber: rendered + 1,
            inputMode,
            lastFrame,
            lastMessage,
            runtime
          });
        } else {
          const message = fitText(`error: ${errorMessage(error)}`, terminal.width || options.cols || 80);
          setFooterMessage(message);
          panelText = '';
          frame = captureErrorFrame({ addressEdit, error, inputMode, options, renderer, runtime, terminal, frameNumber: rendered + 1, lastMessage });
        }
      }

      if (!skipRender) {
        lastFrame = frame;
        headerRedrawTick = 0;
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
        }, {
          onTick: () => renderHeaderOnly({ forceLoading: lastFrame?.loading }),
          tickMs: HEADER_REDRAW_INTERVAL_MS
        });
      } else {
        const deadline = Date.now() + options.intervalMs;
        while (Date.now() < deadline) {
          const key = await terminal.readKey(Math.min(HEADER_REDRAW_INTERVAL_MS, deadline - Date.now()));
          if (key) {
            try {
              await handleInput(key);
            } catch (error) {
              requestRender(fitText(`error: ${errorMessage(error)}`, terminal.width || 80));
            }
          } else {
            renderHeaderOnly({ forceLoading: lastFrame?.loading });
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

/**
 * @param {string} [message]
 * @param {string} [panelText]
 * @returns {CommandResult}
 */
function commandResult(message = '', panelText = '') {
  return {
    message,
    output: panelText || message,
    panelText
  };
}

/** @returns {string} */
function commandHelp() {
  return [
    'Keys:',
    '  header < / >             go back/forward',
    '  header address           edit the current address',
    '  i                         input mode (Esc sends Escape and returns)',
    '  j/k/h/l                   scroll down/up/left/right',
    '  g/G                       scroll to top/bottom',
    '  Ctrl-f / Ctrl-b           scroll down/up by half a screen',
    '  < / >                     go back/forward',
    '  + / - / 0                 zoom in/out/reset',
    '  Enter/Space/Esc/Backspace/Delete pass through to the page',
    '  o / :                     edit address / command prompt',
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
    '  reload / back / forward / zoom / reset-zoom / quit'
  ].join('\n');
}

/**
 * @param {number} ms
 * @param {(wake: () => void) => void} setWake
 * @param {{ onTick?: () => void, tickMs?: number }} [options]
 * @returns {Promise<void>}
 */
function interruptibleDelay(ms, setWake, { onTick = undefined, tickMs = HEADER_REDRAW_INTERVAL_MS } = {}) {
  return new Promise((resolve) => {
    let interval;
    const finish = () => {
      clearTimeout(timer);
      if (interval) clearInterval(interval);
      setWake(() => {});
      resolve();
    };
    const timer = setTimeout(() => {
      finish();
    }, ms);
    if (onTick && tickMs > 0) {
      interval = setInterval(onTick, tickMs);
    }
    setWake(() => {
      finish();
    });
  });
}
