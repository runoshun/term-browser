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
 * @property {CellOption} cell
 * @property {boolean} clearEachFrame
 * @property {boolean | 'auto'} console
 * @property {string} controlSocket
 * @property {number | undefined} cols
 * @property {number} deviceScaleFactor
 * @property {boolean} display
 * @property {number} frames
 * @property {boolean} help
 * @property {number} intervalMs
 * @property {number} keyScrollPixels
 * @property {RendererOption} renderer
 * @property {number} reservedRows
 * @property {number | undefined} rows
 * @property {string} sessionName
 * @property {string} target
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
 * @param {object} params
 * @param {AddressEdit | undefined} params.addressEdit
 * @param {unknown} params.error
 * @param {boolean} params.inputMode
 * @param {CliOptions} params.options
 * @param {Renderer} params.renderer
 * @param {BrowserRuntime} params.runtime
 * @param {TerminalSession} params.terminal
 * @param {number} params.frameNumber
 * @param {string} params.lastMessage
 * @returns {BrowserFrame}
 */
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
    header: formatHeader({ addressEdit, loading: false, pageUrl, width: layout.cols }),
    layout,
    loading: false,
    output,
    pageUrl,
    renderer: renderer.name,
    screenshotBytes: 0,
    status: fitText(`term-browser  ${timeOnly(capturedAt)}  ${pageUrl}`, layout.cols)
  };
}

/**
 * @param {object} params
 * @param {AddressEdit | undefined} params.addressEdit
 * @param {boolean} params.inputMode
 * @param {CliOptions} params.options
 * @param {string} params.panelText
 * @param {Renderer} params.renderer
 * @param {RendererState} params.rendererState
 * @param {BrowserRuntime} params.runtime
 * @param {TerminalSession} params.terminal
 * @param {number} params.frameNumber
 * @param {string} params.lastMessage
 * @returns {Promise<BrowserFrame>}
 */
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
  const loading = await runtime.isLoading();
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
    header: formatHeader({ addressEdit, frameNumber, loading, pageUrl, width: layout.cols }),
    layout,
    loading,
    output,
    pageUrl,
    renderer: renderer.name,
    screenshotBytes: screenshot.length,
    status: fitText(`term-browser  ${timeOnly(capturedAt)}  ${pageUrl}`, layout.cols)
  };
}

/**
 * @param {object} params
 * @param {AddressEdit | undefined} params.addressEdit
 * @param {number} params.frameNumber
 * @param {boolean} params.inputMode
 * @param {BrowserFrame} params.lastFrame
 * @param {string} params.lastMessage
 * @param {BrowserRuntime} params.runtime
 * @returns {BrowserFrame}
 */
function staleLoadingFrame({ addressEdit, frameNumber, inputMode, lastFrame, lastMessage, runtime }) {
  const capturedAt = new Date();
  const pageUrl = safeCurrentUrl(runtime) || lastFrame.pageUrl;
  return {
    ...lastFrame,
    capturedAt,
    footer: formatFooter({ addressEditing: Boolean(addressEdit), inputMode, message: lastMessage, width: lastFrame.layout.cols }),
    frameNumber,
    header: formatHeader({
      addressEdit,
      frameNumber,
      loading: true,
      pageUrl,
      width: lastFrame.layout.cols
    }),
    loading: true,
    pageUrl,
    status: fitText(`term-browser  ${timeOnly(capturedAt)}  ${pageUrl}`, lastFrame.layout.cols)
  };
}

/**
 * @param {BrowserFrame} frame
 * @returns {string}
 */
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

/**
 * @param {{ env?: Record<string, string | undefined>, tmuxSignals?: string[] }} [options]
 * @returns {RendererName}
 */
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

/**
 * @param {Array<string | undefined>} signals
 * @returns {RendererName}
 */
export function detectRendererFromSignals(signals) {
  const text = signals.filter(Boolean).join('\n');
  if (/kitty|ghostty/i.test(text)) return 'kitty';
  if (/iTerm/i.test(text)) return 'iterm2';
  return 'block';
}

/** @returns {string[]} */
function detectTmuxRendererSignals() {
  return [
    tmuxFormat('#{client_termname}'),
    tmuxFormat('#{client_termfeatures}'),
    tmuxEnvironment('KITTY_WINDOW_ID'),
    tmuxEnvironment('GHOSTTY_RESOURCES_DIR'),
    tmuxEnvironment('TERM_PROGRAM')
  ];
}

/**
 * @param {string} format
 * @returns {string}
 */
function tmuxFormat(format) {
  const result = spawnSync('tmux', ['display-message', '-p', format], {
    encoding: 'utf8',
    timeout: 500
  });
  return result.status === 0 ? result.stdout.trim() : '';
}

/**
 * @param {string} name
 * @returns {string}
 */
function tmuxEnvironment(name) {
  const result = spawnSync('tmux', ['show-environment', '-g', name], {
    encoding: 'utf8',
    timeout: 500
  });
  if (result.status !== 0) return '';
  const line = result.stdout.trim();
  return line.startsWith(`${name}=`) ? line.slice(name.length + 1) : '';
}

/**
 * @param {TerminalSession} terminal
 * @returns {KittyPassthrough}
 */
function detectKittyPassthrough(terminal) {
  return terminal.isTerminalDisplay && process.env.TMUX ? 'tmux' : 'none';
}

/** @returns {number} */
function createKittyImageId() {
  return randomInt(1, 0x1000000);
}

/**
 * @param {Renderer} renderer
 * @param {RendererState} rendererState
 * @param {TerminalSession} terminal
 * @returns {RendererState}
 */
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

/**
 * @param {string} command
 * @returns {[string, string]}
 */
function splitCommand(command) {
  const match = command.match(/^(\S+)(?:\s+([\s\S]*))?$/);
  return match ? [match[1], match[2] || ''] : ['', ''];
}

/**
 * @param {string} source
 * @returns {string[]}
 */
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

/**
 * @param {string} source
 * @returns {SnapshotCommand}
 */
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

/**
 * @param {string} source
 * @param {string} commandName
 * @returns {TargetButtonCommand}
 */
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

/**
 * @param {string} source
 * @returns {FillCommand}
 */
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

/**
 * @param {string} source
 * @returns {MouseWheelCommand}
 */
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

/**
 * @param {string} source
 * @returns {number}
 */
function parseZoomCommand(source) {
  const value = source.trim();
  if (!value) throw new Error('usage: zoom <factor|percent>');
  const match = value.match(/^([0-9]+(?:\.[0-9]+)?)(%)?$/);
  if (!match) throw new Error('usage: zoom <factor|percent>');
  const number = Number.parseFloat(match[1]);
  const zoom = match[2] ? number / 100 : number;
  if (!Number.isFinite(zoom) || zoom <= 0) throw new Error('zoom must be positive');
  return zoom;
}

/**
 * @param {number} value
 * @returns {string}
 */
function formatZoom(value) {
  return `${Math.round(value * 100)}%`;
}

/**
 * @param {string} source
 * @param {string} usageText
 * @returns {string}
 */
function requiredSingleArg(source, usageText) {
  const tokens = parseCommandArgs(source);
  if (tokens.length !== 1) throw new Error(`usage: ${usageText}`);
  return tokens[0];
}

/**
 * @param {string | undefined} value
 * @param {string} optionName
 * @returns {number}
 */
function parseNonNegativeCommandInteger(value, optionName) {
  if (!/^[0-9]+$/.test(String(value || ''))) {
    throw new Error(`${optionName} must be a non-negative integer`);
  }
  return Number.parseInt(value, 10);
}

/**
 * @param {string} value
 * @returns {boolean}
 */
function isNumericToken(value) {
  return /^-?\d+(?:\.\d+)?$/.test(value);
}

/**
 * @param {string} text
 * @param {TextPanelLayout} layout
 * @returns {string}
 */
export function formatTextPanel(text, layout) {
  const lines = String(text).split('\n');
  const visibleLines = lines.slice(0, layout.imageRows);
  if (lines.length > layout.imageRows && visibleLines.length > 0) {
    visibleLines[visibleLines.length - 1] = '...';
  }
  return visibleLines.map((line) => fitText(line, layout.cols).padEnd(layout.cols, ' ')).join('\n') + '\n';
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

/**
 * @param {string} text
 * @param {number} width
 * @returns {string}
 */
function fitText(text, width) {
  if (width > 3 && text.length > width) {
    return `${text.slice(0, width - 3)}...`;
  }
  return text;
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function formatValue(value) {
  if (typeof value === 'string') return value;
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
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

/**
 * @param {BrowserRuntime} runtime
 * @returns {string}
 */
function safeCurrentUrl(runtime) {
  try {
    return runtime.currentUrl();
  } catch {
    return '';
  }
}

const NORMAL_MODE_PASS_THROUGH_KEYS = new Set(['Enter', 'Space', 'Escape', 'Backspace', 'Delete']);

/**
 * @param {string} key
 * @returns {string}
 */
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

/**
 * @param {unknown} key
 * @returns {boolean}
 */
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
  loading: '\x1b[48;5;236m\x1b[38;5;81m',
  normalMode: '\x1b[48;5;28m\x1b[38;5;255m',
  spacer: '\x1b[48;5;235m\x1b[38;5;250m'
};

const HEADER_BACK = { end: 3, start: 0 };
const HEADER_FORWARD = { end: 7, start: 4 };
const HEADER_ADDRESS_START = 8;

/**
 * @param {{ addressEditing?: boolean, inputMode?: boolean }} [options]
 * @returns {string}
 */
function keyGuide({ addressEditing = false, inputMode = false } = {}) {
  if (addressEditing) {
    return 'edit address | Enter open | Esc cancel | arrows move | C-u clear';
  }
  if (inputMode) {
    return 'type page | Esc pass+normal | Enter/Space/Backspace/Delete pass';
  }
  return 'i input | j/k/h/l scroll | g/G top/bottom | C-f/C-b half | </> nav | +/-/0 zoom | o/: cmd | q quit';
}

const LOADING_SPINNER = ['-', '\\', '|', '/'];

/**
 * @param {object} options
 * @param {AddressEdit | undefined} [options.addressEdit]
 * @param {number} [options.frameNumber]
 * @param {boolean} [options.loading]
 * @param {string} [options.pageUrl]
 * @param {number} options.width
 * @returns {string}
 */
export function formatHeader({ addressEdit = undefined, frameNumber = 0, loading = false, pageUrl = '', width }) {
  const cols = Math.max(0, width);
  if (cols === 0) return '';

  let output = '';
  output += styledSegment(' < ', Math.min(3, cols), STYLE.button);
  output += styledSegment(' ', clamp(cols - outputVisibleWidth(output), 0, 1), STYLE.spacer);
  output += styledSegment(' > ', clamp(cols - outputVisibleWidth(output), 0, 3), STYLE.button);
  output += styledSegment(' ', clamp(cols - outputVisibleWidth(output), 0, 1), STYLE.spacer);

  const loadingWidth = loading && cols - outputVisibleWidth(output) > 0 ? 2 : 0;
  const addressWidth = cols - outputVisibleWidth(output) - loadingWidth;
  if (addressWidth > 0) {
    output += addressEdit
      ? formatEditableAddress(addressEdit, addressWidth)
      : styledSegment(` ${pageUrl || 'about:blank'}`, addressWidth, STYLE.address);
  }
  if (loadingWidth > 0) {
    const spinner = LOADING_SPINNER[Math.abs(frameNumber) % LOADING_SPINNER.length];
    output += styledSegment(spinner, loadingWidth, STYLE.loading);
  }
  return output;
}

/**
 * @param {AddressEdit} addressEdit
 * @param {number} width
 * @returns {string}
 */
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

/**
 * @param {object} options
 * @param {boolean} [options.addressEditing]
 * @param {boolean} [options.inputMode]
 * @param {string} [options.message]
 * @param {number} options.width
 * @returns {string}
 */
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

/**
 * @param {string} text
 * @param {number} width
 * @param {string} style
 * @returns {string}
 */
function styledSegment(text, width, style) {
  if (width <= 0) return '';
  return `${style}${clipText(text, width).padEnd(width, ' ')}${RESET}`;
}

/**
 * @param {string} text
 * @returns {number}
 */
function outputVisibleWidth(text) {
  return text.replace(/\x1b\[[0-9;]*m/g, '').length;
}

/**
 * @param {string} text
 * @param {number} width
 * @returns {string}
 */
function clipText(text, width) {
  if (width <= 0) return '';
  if (text.length <= width) return text;
  if (width > 3) return `${text.slice(0, width - 3)}...`;
  return text.slice(0, width);
}

/**
 * @param {Date} date
 * @returns {string}
 */
function timeOnly(date) {
  return date.toTimeString().slice(0, 8);
}

/**
 * @param {TerminalCellPoint} mouse
 * @param {MouseFrame} frame
 * @returns {HeaderAction}
 */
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

/**
 * @param {TerminalCellPoint} mouse
 * @param {MouseFrame} frame
 * @returns {BrowserPoint | undefined}
 */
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

/**
 * @param {number} value
 * @param {number} minimum
 * @param {number} maximum
 * @returns {number}
 */
function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}
