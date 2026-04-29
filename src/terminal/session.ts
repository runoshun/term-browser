import { openSync } from "node:fs";
import tty from "node:tty";
import { toPositiveInteger } from "../utils.js";

export type TerminalInput = {
  destroy?: (() => void) | undefined;
  isTTY?: boolean | undefined;
  off?: ((event: string, listener: (chunk: Buffer | string) => void) => unknown) | undefined;
  on?: ((event: string, listener: (chunk: Buffer | string) => void) => unknown) | undefined;
  resume?: (() => void) | undefined;
  setRawMode?: ((enabled: boolean) => void) | undefined;
};

export type TerminalOutput = {
  columns?: number | undefined;
  isTTY?: boolean | undefined;
  rows?: number | undefined;
  write: (value: string) => unknown;
};

export type TerminalSessionOptions = {
  altScreen?: boolean | "auto" | undefined;
  clearEachFrame?: boolean | undefined;
  console?: boolean | "auto" | undefined;
  display?: boolean | undefined;
  frames?: number | undefined;
  input: TerminalInput;
  output: TerminalOutput;
};

export type TerminalCellOptions = {
  height?: number | undefined;
  mode?: string | undefined;
  width?: number | undefined;
};

export type TerminalLayoutOptions = {
  cell: TerminalCellOptions;
  cols?: number | undefined;
  reservedRows: number;
  rows?: number | undefined;
};

export type TerminalLayout = {
  cellHeight: number;
  cellPixelRatio: number;
  cellWidth: number;
  cols: number;
  footerRows: number;
  headerRows: number;
  imageRows: number;
  imageTop: number;
  rows: number;
  viewportHeight: number;
  viewportWidth: number;
};

export type TerminalPixelSize = {
  height: number;
  width: number;
};

export type MeasuredCellSize = {
  height: number;
  physicalHeight?: number | undefined;
  physicalWidth?: number | undefined;
  pixelRatio?: number | undefined;
  width: number;
};

export type MeasuredCellSizeOptions = {
  cols: number;
  fallbackHeight?: number | undefined;
  fallbackWidth?: number | undefined;
  height: number;
  rows: number;
  width: number;
};

type TerminalMouseAction = "press" | "release" | "drag" | "wheel";
type TerminalMouseButton = "left" | "middle" | "right" | "none" | "wheelUp" | "wheelDown" | "wheel";

export type TerminalMouseEvent = {
  action: TerminalMouseAction;
  button: TerminalMouseButton;
  rawButton: number;
  type: "mouse";
  x: number;
  y: number;
};

export type TerminalInputEvent = string | TerminalMouseEvent;

type PendingKeyRead = {
  resolve: (value: TerminalInputEvent) => void;
  timer: ReturnType<typeof setTimeout>;
};

type ParsedMouseInput = {
  event: TerminalMouseEvent;
  length: number;
};

type ParsedTerminalKeyInput = {
  event: string;
  length: number;
};

/**
 * @typedef {object} TerminalInput
 * @property {boolean} [isTTY]
 * @property {(enabled: boolean) => void} [setRawMode]
 * @property {() => void} [resume]
 * @property {(event: string, listener: (chunk: Buffer | string) => void) => unknown} [on]
 * @property {(event: string, listener: (chunk: Buffer | string) => void) => unknown} [off]
 * @property {() => void} [destroy]
 */

/**
 * @typedef {object} TerminalOutput
 * @property {number} [columns]
 * @property {number} [rows]
 * @property {boolean} [isTTY]
 * @property {(value: string) => unknown} write
 */

/**
 * @typedef {object} TerminalSessionOptions
 * @property {boolean|'auto'} [altScreen] Force alternate screen usage on or off.
 * @property {boolean} [clearEachFrame] Clear the visible frame before each render.
 * @property {boolean|'auto'} [console] Enable keyboard and mouse input handling.
 * @property {boolean} [display] Enable terminal display output.
 * @property {number} [frames] Requested frame count; single-frame sessions skip alt screen by default.
 * @property {TerminalInput} input Input stream used as a fallback when /dev/tty cannot be opened.
 * @property {TerminalOutput} output Terminal output stream.
 */

/**
 * @typedef {object} TerminalCellOptions
 * @property {string} [mode] Cell sizing mode. The value "auto" enables terminal pixel measurement.
 * @property {number} [width] Fallback cell width in pixels.
 * @property {number} [height] Fallback cell height in pixels.
 */

/**
 * @typedef {object} TerminalLayoutOptions
 * @property {number} [cols] Explicit terminal column count.
 * @property {number} [rows] Explicit terminal row count.
 * @property {number} reservedRows Rows reserved for header/footer chrome.
 * @property {TerminalCellOptions} cell Cell sizing configuration.
 */

/**
 * @typedef {object} TerminalLayout
 * @property {number} cellHeight Effective cell height in CSS pixels.
 * @property {number} cellPixelRatio Inferred terminal pixel ratio.
 * @property {number} cellWidth Effective cell width in CSS pixels.
 * @property {number} cols Terminal column count.
 * @property {number} footerRows Rows reserved for footer content.
 * @property {number} headerRows Rows reserved for header content.
 * @property {number} imageTop Zero-based row offset where image output begins.
 * @property {number} imageRows Rows available for image output.
 * @property {number} rows Terminal row count.
 * @property {number} viewportHeight Render viewport height in CSS pixels.
 * @property {number} viewportWidth Render viewport width in CSS pixels.
 */

/**
 * @typedef {object} TerminalPixelSize
 * @property {number} width Text area width in physical pixels.
 * @property {number} height Text area height in physical pixels.
 */

/**
 * @typedef {object} MeasuredCellSize
 * @property {number} height Cell height in CSS pixels.
 * @property {number} [physicalHeight] Cell height in physical terminal pixels.
 * @property {number} [physicalWidth] Cell width in physical terminal pixels.
 * @property {number} [pixelRatio] Inferred ratio between physical terminal pixels and CSS pixels.
 * @property {number} width Cell width in CSS pixels.
 */

/**
 * @typedef {object} MeasuredCellSizeOptions
 * @property {number} cols Terminal column count.
 * @property {number} [fallbackHeight] Fallback cell height in CSS pixels.
 * @property {number} [fallbackWidth] Fallback cell width in CSS pixels.
 * @property {number} height Text area height in physical pixels.
 * @property {number} rows Terminal row count.
 * @property {number} width Text area width in physical pixels.
 */

/**
 * @typedef {'press' | 'release' | 'drag' | 'wheel'} TerminalMouseAction
 */

/**
 * @typedef {'left' | 'middle' | 'right' | 'none' | 'wheelUp' | 'wheelDown' | 'wheel'} TerminalMouseButton
 */

/**
 * @typedef {object} TerminalMouseEvent
 * @property {TerminalMouseAction} action Mouse action decoded from SGR input.
 * @property {TerminalMouseButton} button Mouse button or wheel direction.
 * @property {number} rawButton Raw SGR mouse button code.
 * @property {'mouse'} type Input event discriminator.
 * @property {number} x One-based terminal column.
 * @property {number} y One-based terminal row.
 */

/**
 * @typedef {string | TerminalMouseEvent} TerminalInputEvent
 */

/**
 * @typedef {object} PendingKeyRead
 * @property {(value: TerminalInputEvent) => void} resolve Promise resolver waiting for the next input event.
 * @property {ReturnType<typeof setTimeout>} timer Timeout that resolves the read with an empty string.
 */

/**
 * @typedef {object} ParsedMouseInput
 * @property {TerminalMouseEvent} event Decoded mouse event.
 * @property {number} length Number of characters consumed from the input buffer.
 */

/**
 * @typedef {object} ParsedTerminalKeyInput
 * @property {string} event Decoded terminal key name.
 * @property {number} length Number of characters consumed from the input buffer.
 */

export class TerminalSession {
  activeInput: TerminalInput | undefined;
  altScreen: boolean | "auto" | undefined;
  altScreenActive: boolean;
  clearEachFrame: boolean | undefined;
  console: boolean | "auto" | undefined;
  display: boolean | undefined;
  frames: number | undefined;
  input: TerminalInput;
  inputBuffer: string;
  keyQueue: TerminalInputEvent[];
  measuredCell: MeasuredCellSize | undefined;
  mouseTrackingActive: boolean;
  onData: (chunk: Buffer | string) => void;
  output: TerminalOutput;
  pendingReads: PendingKeyRead[];
  rawModeActive: boolean;
  terminalStarted: boolean;
  width: number;

  /**
   * @param {TerminalSessionOptions} options Session configuration.
   */
  constructor({
    altScreen,
    clearEachFrame,
    console,
    display,
    frames,
    input,
    output,
  }: TerminalSessionOptions) {
    this.altScreen = altScreen;
    this.clearEachFrame = clearEachFrame;
    this.console = console;
    this.display = display;
    this.frames = frames;
    this.input = input;
    this.output = output;
    /** @type {TerminalInputEvent[]} */
    this.keyQueue = [];
    /** @type {PendingKeyRead[]} */
    this.pendingReads = [];
    this.inputBuffer = "";
    this.mouseTrackingActive = false;
    this.rawModeActive = false;
    this.terminalStarted = false;
    this.altScreenActive = false;
    /** @type {TerminalInput | undefined} */
    this.activeInput = undefined;
    /** @type {MeasuredCellSize | undefined} */
    this.measuredCell = undefined;
    this.width = output.columns || Number(process.env.COLUMNS) || 80;
    this.onData = (chunk) => this.handleData(chunk);
  }

  /** @returns {boolean} Whether output is an interactive terminal display. */
  get isTerminalDisplay() {
    return this.display && this.output.isTTY;
  }

  /** @returns {boolean} Whether raw input is currently available. */
  get inputActive() {
    return this.isTerminalDisplay && Boolean(this.activeInput) && this.rawModeActive;
  }

  /** @returns {void} */
  start() {
    if (!this.isTerminalDisplay) return;
    this.terminalStarted = true;
    this.output.write("\x1b[?25l");
    if (this.shouldUseAltScreen()) {
      this.altScreenActive = true;
      this.output.write("\x1b[?1049h");
    }
    this.output.write("\x1b[H\x1b[2J\x1b[3J");

    if (this.console === false) return;

    this.activeInput = this.openInput();
    if (this.activeInput) {
      this.activeInput.setRawMode(true);
      this.activeInput.resume();
      this.activeInput.on("data", this.onData);
      this.rawModeActive = true;
      this.enableMouseTracking();
    }
  }

  /** @returns {void} */
  stop() {
    this.resolvePending("");
    this.disableMouseTracking();
    if (this.rawModeActive) {
      this.activeInput?.off("data", this.onData);
      this.activeInput?.setRawMode(false);
      this.rawModeActive = false;
    }
    if (this.activeInput && this.activeInput !== this.input) {
      this.activeInput.destroy();
    }
    this.activeInput = undefined;
    if (!this.terminalStarted) return;
    this.output.write("\x1b[?25h");
    if (this.altScreenActive) {
      this.output.write("\x1b[?1049l");
    }
    this.terminalStarted = false;
    this.altScreenActive = false;
  }

  /**
   * @param {TerminalLayoutOptions} options Terminal and cell sizing inputs.
   * @returns {TerminalLayout} Computed terminal layout for one frame.
   */
  layout({ cols, rows, reservedRows, cell }) {
    const rowCount =
      toPositiveInteger(rows) ||
      toPositiveInteger(this.output.rows) ||
      toPositiveInteger(process.env.LINES) ||
      24;
    const colCount =
      toPositiveInteger(cols) ||
      toPositiveInteger(this.output.columns) ||
      toPositiveInteger(process.env.COLUMNS) ||
      80;
    /** @type {MeasuredCellSize | undefined} */
    const measuredCell = cell.mode === "auto" ? this.measuredCell : undefined;
    const cellWidth = measuredCell?.width || cell.width || 10;
    const cellHeight = measuredCell?.height || cell.height || 20;
    const chromeRows = rowCount > reservedRows + 4 ? reservedRows : 0;
    const headerRows = chromeRows >= 1 ? 1 : 0;
    const footerRows = chromeRows >= 2 ? 1 : 0;
    const imageTop = headerRows;
    const imageRows = Math.max(1, rowCount - headerRows - footerRows);
    const viewportWidth = Math.max(1, Math.round(colCount * cellWidth));
    const viewportHeight = Math.max(1, Math.round(imageRows * cellHeight));
    this.width = colCount;
    return {
      cellHeight: viewportHeight / imageRows,
      cellPixelRatio: measuredCell?.pixelRatio || 1,
      cellWidth: viewportWidth / colCount,
      cols: colCount,
      footerRows,
      headerRows,
      imageTop,
      imageRows,
      rows: rowCount,
      viewportHeight,
      viewportWidth,
    };
  }

  /**
   * @param {{ cell?: TerminalCellOptions, timeoutMs?: number }} [options] Cell detection options.
   * @returns {Promise<MeasuredCellSize | undefined>} Measured cell size, when the terminal replies in time.
   */
  async detectCellSize({
    cell,
    timeoutMs = 120,
  }: {
    cell?: TerminalCellOptions | undefined;
    timeoutMs?: number | undefined;
  } = {}): Promise<MeasuredCellSize | undefined> {
    if (cell?.mode !== "auto" || !this.isTerminalDisplay || !this.activeInput) return undefined;

    const rows = toPositiveInteger(this.output.rows) || toPositiveInteger(process.env.LINES);
    const cols = toPositiveInteger(this.output.columns) || toPositiveInteger(process.env.COLUMNS);
    if (!rows || !cols) return undefined;

    const pixels = await this.queryTextAreaPixels(timeoutMs);
    if (!pixels) return undefined;

    this.measuredCell = measuredCellSize({
      cols,
      fallbackHeight: cell.height,
      fallbackWidth: cell.width,
      height: pixels.height,
      rows,
      width: pixels.width,
    });
    return this.measuredCell;
  }

  /**
   * @param {number} timeoutMs Timeout for the terminal pixel-size query.
   * @returns {Promise<TerminalPixelSize | undefined>} Terminal text-area dimensions.
   */
  async queryTextAreaPixels(timeoutMs: number): Promise<TerminalPixelSize | undefined> {
    const input = this.activeInput;
    const mouseWasActive = this.mouseTrackingActive;
    this.disableMouseTracking();
    if (this.rawModeActive) {
      input.off("data", this.onData);
    }

    let timer;
    let onData;
    try {
      return await new Promise<TerminalPixelSize | undefined>((resolve) => {
        let buffer = "";
        const finish = (value: TerminalPixelSize | undefined) => {
          clearTimeout(timer);
          input.off("data", onData);
          resolve(value);
        };
        onData = (chunk) => {
          buffer += chunk.toString("utf8");
          const match = buffer.match(/\x1b\[4;([0-9]+);([0-9]+)t/);
          if (match) {
            finish({
              height: Number.parseInt(match[1], 10),
              width: Number.parseInt(match[2], 10),
            });
          }
        };
        input.on("data", onData);
        this.output.write("\x1b[14t");
        timer = setTimeout(() => finish(undefined), timeoutMs);
      });
    } finally {
      input.off("data", onData);
      if (this.rawModeActive) {
        input.on("data", this.onData);
      }
      if (mouseWasActive) {
        this.enableMouseTracking();
      }
    }
  }

  /**
   * @param {string} imageOutput Rendered image escape output.
   * @param {string} header Header line to render when space is reserved.
   * @param {string} footer Footer line to render when space is reserved.
   * @param {Partial<TerminalLayout>} [layout] Layout returned by {@link TerminalSession#layout}.
   * @returns {void}
   */
  render(
    imageOutput: string,
    header: string,
    footer: string,
    layout: Partial<TerminalLayout> = {},
  ): void {
    if (!this.isTerminalDisplay) return;
    const headerRows = toPositiveInteger(layout.headerRows);
    const footerRows = toPositiveInteger(layout.footerRows);
    if (this.clearEachFrame) {
      this.output.write("\x1b[H\x1b[2J");
    } else {
      this.output.write("\x1b[H");
    }
    if (headerRows > 0) {
      this.output.write(`\x1b[1;1H\x1b[2K${header}`);
    }
    const imageTop = toPositiveInteger(layout.imageTop) || headerRows;
    const imageRow = Math.max(1, imageTop + 1);
    this.output.write(`\x1b[${imageRow};1H`);
    this.output.write(stripTrailingLineFeed(imageOutput));
    this.output.write("\x1b[J");
    const row = toPositiveInteger(this.output.rows) || 24;
    if (footerRows > 0 && row > 1) {
      this.output.write(`\x1b[${row};1H\x1b[2K${footer}`);
    }
  }

  /**
   * @param {string} header Header line to update.
   * @param {Partial<TerminalLayout>} [layout] Layout returned by {@link TerminalSession#layout}.
   * @returns {void}
   */
  renderHeader(header: string, layout: Partial<TerminalLayout> = {}): void {
    if (!this.isTerminalDisplay) return;
    const headerRows = toPositiveInteger(layout.headerRows);
    if (headerRows <= 0) return;
    this.output.write(`\x1b[1;1H\x1b[2K${header}`);
  }

  /**
   * @param {number} timeoutMs Maximum wait for one input event.
   * @returns {Promise<TerminalInputEvent>} Next queued or live input event; empty string on timeout.
   */
  readKey(timeoutMs: number): Promise<TerminalInputEvent> {
    if (this.keyQueue.length > 0) {
      return Promise.resolve(this.keyQueue.shift() || "");
    }
    return new Promise<TerminalInputEvent>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingReads = this.pendingReads.filter((entry) => entry.resolve !== resolve);
        resolve("");
      }, timeoutMs);
      this.pendingReads.push({ resolve, timer });
    });
  }

  /**
   * @param {Buffer | string} chunk Raw terminal input chunk.
   * @returns {void}
   */
  handleData(chunk) {
    this.inputBuffer += chunk.toString("utf8");
    while (this.inputBuffer.length > 0) {
      const mouse = parseSgrMouse(this.inputBuffer);
      if (mouse) {
        this.emitInput(mouse.event);
        this.inputBuffer = this.inputBuffer.slice(mouse.length);
        continue;
      }

      if (isPotentialSgrMousePrefix(this.inputBuffer)) {
        break;
      }

      const terminalKey = parseTerminalKey(this.inputBuffer);
      if (terminalKey) {
        this.emitInput(terminalKey.event);
        this.inputBuffer = this.inputBuffer.slice(terminalKey.length);
        continue;
      }

      if (isPotentialTerminalKeyPrefix(this.inputBuffer)) {
        break;
      }

      this.emitInput(this.inputBuffer[0]);
      this.inputBuffer = this.inputBuffer.slice(1);
    }
  }

  /**
   * @param {TerminalInputEvent} value Input event to resolve or queue.
   * @returns {void}
   */
  emitInput(value) {
    if (this.pendingReads.length > 0) {
      const pending = this.pendingReads.shift();
      clearTimeout(pending.timer);
      pending.resolve(value);
    } else {
      this.keyQueue.push(value);
    }
  }

  /**
   * @param {TerminalInputEvent} value Value used to resolve all pending reads.
   * @returns {void}
   */
  resolvePending(value) {
    for (const pending of this.pendingReads.splice(0)) {
      clearTimeout(pending.timer);
      pending.resolve(value);
    }
  }

  /** @returns {boolean} Whether this session should enter the terminal alternate screen. */
  shouldUseAltScreen() {
    if (this.altScreen === true) return true;
    if (this.altScreen === false) return false;
    return this.frames !== 1;
  }

  /**
   * @returns {TerminalInput | undefined} Input stream for raw terminal events.
   */
  openInput() {
    try {
      const fd = openSync("/dev/tty", "r+");
      return new tty.ReadStream(fd);
    } catch {
      if (this.input.isTTY && typeof this.input.setRawMode === "function") {
        return this.input;
      }
      return undefined;
    }
  }

  /** @returns {void} */
  enableMouseTracking() {
    if (this.mouseTrackingActive || !this.isTerminalDisplay) return;
    this.output.write("\x1b[?1000;1006h");
    this.mouseTrackingActive = true;
  }

  /** @returns {void} */
  disableMouseTracking() {
    if (!this.mouseTrackingActive || !this.isTerminalDisplay) return;
    this.output.write("\x1b[?1000;1002;1006;1016l");
    this.mouseTrackingActive = false;
  }
}

/**
 * @param {string} value Rendered terminal output.
 * @returns {string} Output without one trailing line feed.
 */
function stripTrailingLineFeed(value) {
  return value.endsWith("\n") ? value.slice(0, -1) : value;
}

/**
 * @param {string} text Buffered terminal input.
 * @returns {ParsedMouseInput | undefined} Decoded mouse event and consumed length.
 */
function parseSgrMouse(text: string): ParsedMouseInput | undefined {
  const match = text.match(/^\x1b\[<(\d+);(\d+);(\d+)([mM])/);
  if (!match) return undefined;

  const code = Number.parseInt(match[1], 10);
  const x = Number.parseInt(match[2], 10);
  const y = Number.parseInt(match[3], 10);
  const final = match[4];
  const lowButton = code & 0b11;
  const drag = (code & 32) !== 0;
  const wheel = (code & 64) !== 0;

  const buttons: TerminalMouseButton[] = ["left", "middle", "right", "none"];
  let button: TerminalMouseButton = buttons[lowButton] || "none";
  let action: TerminalMouseAction =
    final === "m" || lowButton === 3 ? "release" : drag ? "drag" : "press";
  if (wheel) {
    button = lowButton === 0 ? "wheelUp" : lowButton === 1 ? "wheelDown" : "wheel";
    action = "wheel";
  }

  return {
    event: {
      action,
      button,
      rawButton: code,
      type: "mouse",
      x,
      y,
    },
    length: match[0].length,
  };
}

/**
 * @param {string} text Buffered terminal input.
 * @returns {boolean} Whether the text may become an SGR mouse sequence.
 */
function isPotentialSgrMousePrefix(text: string): boolean {
  if (text === "\x1b") return false;
  return /^\x1b(?:\[|\[<\d*(?:;\d*){0,2})?$/.test(text);
}

/** @type {Map<string, string>} */
const TERMINAL_KEY_SEQUENCES = new Map([
  ["\x1b[A", "ArrowUp"],
  ["\x1b[B", "ArrowDown"],
  ["\x1b[C", "ArrowRight"],
  ["\x1b[D", "ArrowLeft"],
  ["\x1b[H", "Home"],
  ["\x1b[F", "End"],
  ["\x1bOH", "Home"],
  ["\x1bOF", "End"],
  ["\x1b[1~", "Home"],
  ["\x1b[4~", "End"],
  ["\x1b[5~", "PageUp"],
  ["\x1b[6~", "PageDown"],
  ["\x1b[3~", "Delete"],
  ["\x1b[Z", "Shift+Tab"],
]);

/**
 * @param {string} text Buffered terminal input.
 * @returns {ParsedTerminalKeyInput | undefined} Decoded key event and consumed length.
 */
function parseTerminalKey(text: string): ParsedTerminalKeyInput | undefined {
  for (const [sequence, event] of TERMINAL_KEY_SEQUENCES) {
    if (text.startsWith(sequence)) {
      return { event, length: sequence.length };
    }
  }
  return undefined;
}

/**
 * @param {string} text Buffered terminal input.
 * @returns {boolean} Whether the text may become a supported terminal key sequence.
 */
function isPotentialTerminalKeyPrefix(text: string): boolean {
  if (text === "\x1b") return false;
  for (const sequence of TERMINAL_KEY_SEQUENCES.keys()) {
    if (sequence.startsWith(text)) return true;
  }
  return false;
}

/**
 * @param {MeasuredCellSizeOptions} options Terminal text-area and fallback cell dimensions.
 * @returns {MeasuredCellSize | undefined} Inferred cell dimensions, when inputs are valid.
 */
export function measuredCellSize({
  cols,
  fallbackHeight = 20,
  fallbackWidth = 10,
  height,
  rows,
  width,
}) {
  const colCount = toPositiveInteger(cols);
  const rowCount = toPositiveInteger(rows);
  const pixelWidth = toPositiveInteger(width);
  const pixelHeight = toPositiveInteger(height);
  if (!colCount || !rowCount || !pixelWidth || !pixelHeight) return undefined;
  const physicalWidth = pixelWidth / colCount;
  const physicalHeight = pixelHeight / rowCount;
  const pixelRatio = inferCellPixelRatio({
    fallbackHeight,
    fallbackWidth,
    physicalHeight,
    physicalWidth,
  });
  return {
    height: Math.max(1, physicalHeight / pixelRatio),
    physicalHeight,
    physicalWidth,
    pixelRatio,
    width: Math.max(1, physicalWidth / pixelRatio),
  };
}

/**
 * @param {{ fallbackHeight?: number, fallbackWidth?: number, physicalHeight: number, physicalWidth: number }} options Cell dimensions and fallbacks.
 * @returns {number} Inferred terminal pixel ratio.
 */
function inferCellPixelRatio({ fallbackHeight, fallbackWidth, physicalHeight, physicalWidth }) {
  const widthRatio = physicalWidth / (toPositiveInteger(fallbackWidth) || 10);
  const heightRatio = physicalHeight / (toPositiveInteger(fallbackHeight) || 20);
  const ratio = Math.max(widthRatio, heightRatio);
  if (ratio < 1.5) return 1;
  return Math.max(1, Math.min(4, Math.round(ratio)));
}
