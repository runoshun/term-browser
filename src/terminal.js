import { createInterface } from 'node:readline/promises';
import { openSync } from 'node:fs';
import tty from 'node:tty';

export class TerminalSession {
  constructor({ altScreen, clearEachFrame, console, display, frames, input, output }) {
    this.altScreen = altScreen;
    this.clearEachFrame = clearEachFrame;
    this.console = console;
    this.display = display;
    this.frames = frames;
    this.input = input;
    this.output = output;
    this.keyQueue = [];
    this.pendingReads = [];
    this.inputBuffer = '';
    this.mouseTrackingActive = false;
    this.rawModeActive = false;
    this.terminalStarted = false;
    this.altScreenActive = false;
    this.activeInput = undefined;
    this.width = output.columns || Number(process.env.COLUMNS) || 80;
    this.onData = (chunk) => this.handleData(chunk);
  }

  get isTerminalDisplay() {
    return this.display && this.output.isTTY;
  }

  get inputActive() {
    return this.isTerminalDisplay && Boolean(this.activeInput) && this.rawModeActive;
  }

  start() {
    if (!this.isTerminalDisplay) return;
    this.terminalStarted = true;
    this.output.write('\x1b[?25l');
    if (this.shouldUseAltScreen()) {
      this.altScreenActive = true;
      this.output.write('\x1b[?1049h');
    }
    this.output.write('\x1b[H\x1b[2J\x1b[3J');

    if (this.console === false) return;

    this.activeInput = this.openInput();
    if (this.activeInput) {
      this.activeInput.setRawMode(true);
      this.activeInput.resume();
      this.activeInput.on('data', this.onData);
      this.rawModeActive = true;
      this.enableMouseTracking();
    }
  }

  stop() {
    this.resolvePending('');
    this.disableMouseTracking();
    if (this.rawModeActive) {
      this.activeInput?.off('data', this.onData);
      this.activeInput?.setRawMode(false);
      this.rawModeActive = false;
    }
    if (this.activeInput && this.activeInput !== this.input) {
      this.activeInput.destroy();
    }
    this.activeInput = undefined;
    if (!this.terminalStarted) return;
    this.output.write('\x1b[?25h');
    if (this.altScreenActive) {
      this.output.write('\x1b[?1049l');
    }
    this.terminalStarted = false;
    this.altScreenActive = false;
  }

  layout({ cols, rows, reservedRows, cell }) {
    const rowCount = positiveInteger(rows) || positiveInteger(this.output.rows) || positiveInteger(process.env.LINES) || 24;
    const colCount = positiveInteger(cols) || positiveInteger(this.output.columns) || positiveInteger(process.env.COLUMNS) || 80;
    const measuredCell = cell.mode === 'auto' ? this.measuredCell : undefined;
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
      viewportWidth
    };
  }

  async detectCellSize({ cell, timeoutMs = 120 } = {}) {
    if (cell?.mode !== 'auto' || !this.isTerminalDisplay || !this.activeInput) return undefined;

    const rows = positiveInteger(this.output.rows) || positiveInteger(process.env.LINES);
    const cols = positiveInteger(this.output.columns) || positiveInteger(process.env.COLUMNS);
    if (!rows || !cols) return undefined;

    const pixels = await this.queryTextAreaPixels(timeoutMs);
    if (!pixels) return undefined;

    this.measuredCell = measuredCellSize({
      cols,
      fallbackHeight: cell.height,
      fallbackWidth: cell.width,
      height: pixels.height,
      rows,
      width: pixels.width
    });
    return this.measuredCell;
  }

  async queryTextAreaPixels(timeoutMs) {
    const input = this.activeInput;
    const mouseWasActive = this.mouseTrackingActive;
    this.disableMouseTracking();
    if (this.rawModeActive) {
      input.off('data', this.onData);
    }

    let timer;
    let onData;
    try {
      return await new Promise((resolve) => {
        let buffer = '';
        const finish = (value) => {
          clearTimeout(timer);
          input.off('data', onData);
          resolve(value);
        };
        onData = (chunk) => {
          buffer += chunk.toString('utf8');
          const match = buffer.match(/\x1b\[4;([0-9]+);([0-9]+)t/);
          if (match) {
            finish({
              height: Number.parseInt(match[1], 10),
              width: Number.parseInt(match[2], 10)
            });
          }
        };
        input.on('data', onData);
        this.output.write('\x1b[14t');
        timer = setTimeout(() => finish(undefined), timeoutMs);
      });
    } finally {
      input.off('data', onData);
      if (this.rawModeActive) {
        input.on('data', this.onData);
      }
      if (mouseWasActive) {
        this.enableMouseTracking();
      }
    }
  }

  render(imageOutput, header, footer, layout = {}) {
    if (!this.isTerminalDisplay) return;
    const headerRows = positiveInteger(layout.headerRows);
    const footerRows = positiveInteger(layout.footerRows);
    if (this.clearEachFrame) {
      this.output.write('\x1b[H\x1b[2J');
    } else {
      this.output.write('\x1b[H');
    }
    if (headerRows > 0) {
      this.output.write(`\x1b[1;1H\x1b[2K${header}`);
    }
    const imageTop = positiveInteger(layout.imageTop) || headerRows;
    const imageRow = Math.max(1, imageTop + 1);
    this.output.write(`\x1b[${imageRow};1H`);
    this.output.write(stripTrailingLineFeed(imageOutput));
    this.output.write('\x1b[J');
    const row = positiveInteger(this.output.rows) || 24;
    if (footerRows > 0 && row > 1) {
      this.output.write(`\x1b[${row};1H\x1b[2K${footer}`);
    }
  }

  async prompt(label, { initialText = '' } = {}) {
    if (!this.isTerminalDisplay || !this.activeInput) return '';
    this.disableMouseTracking();
    if (this.rawModeActive) {
      this.activeInput.off('data', this.onData);
      this.activeInput.setRawMode(false);
      this.rawModeActive = false;
    }

    const row = positiveInteger(this.output.rows) || 24;
    this.output.write(`\x1b[${row};1H\x1b[2K${label}`);
    this.output.write('\x1b[?25h');
    const queuedInput = this.takeQueuedPromptInput();
    let readline;
    let answer = '';
    try {
      if (queuedInput.complete) {
        answer = queuedInput.text;
        this.output.write(`${answer}\n`);
      } else {
        readline = createInterface({ input: this.activeInput, output: this.output, terminal: true });
        const seedText = queuedInput.text || initialText;
        if (seedText) readline.write(seedText);
        answer = await readline.question('');
      }
    } finally {
      readline?.close();
      this.output.write('\x1b[?25l');
      this.activeInput.setRawMode(true);
      this.activeInput.resume();
      this.activeInput.on('data', this.onData);
      this.rawModeActive = true;
      this.enableMouseTracking();
    }
    return answer;
  }

  takeQueuedPromptInput() {
    let text = '';
    let consumed = 0;
    for (const value of this.keyQueue) {
      if (typeof value !== 'string') break;
      consumed += 1;
      if (value === '\r' || value === '\n') {
        this.keyQueue.splice(0, consumed);
        return { complete: true, text };
      }
      if (value === '\b' || value === '\x7f') {
        text = text.slice(0, -1);
      } else {
        text += value;
      }
    }

    if (consumed > 0) {
      this.keyQueue.splice(0, consumed);
    }
    return { complete: false, text };
  }

  readKey(timeoutMs) {
    if (this.keyQueue.length > 0) {
      return Promise.resolve(this.keyQueue.shift());
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingReads = this.pendingReads.filter((entry) => entry.resolve !== resolve);
        resolve('');
      }, timeoutMs);
      this.pendingReads.push({ resolve, timer });
    });
  }

  handleData(chunk) {
    this.inputBuffer += chunk.toString('utf8');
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

  emitInput(value) {
    if (this.pendingReads.length > 0) {
      const pending = this.pendingReads.shift();
      clearTimeout(pending.timer);
      pending.resolve(value);
    } else {
      this.keyQueue.push(value);
    }
  }

  resolvePending(value) {
    for (const pending of this.pendingReads.splice(0)) {
      clearTimeout(pending.timer);
      pending.resolve(value);
    }
  }

  shouldUseAltScreen() {
    if (this.altScreen === true) return true;
    if (this.altScreen === false) return false;
    return this.frames !== 1;
  }

  openInput() {
    try {
      const fd = openSync('/dev/tty', 'r+');
      return new tty.ReadStream(fd);
    } catch {
      if (this.input.isTTY && typeof this.input.setRawMode === 'function') {
        return this.input;
      }
      return undefined;
    }
  }

  enableMouseTracking() {
    if (this.mouseTrackingActive || !this.isTerminalDisplay) return;
    this.output.write('\x1b[?1000;1006h');
    this.mouseTrackingActive = true;
  }

  disableMouseTracking() {
    if (!this.mouseTrackingActive || !this.isTerminalDisplay) return;
    this.output.write('\x1b[?1000;1002;1006;1016l');
    this.mouseTrackingActive = false;
  }
}

function stripTrailingLineFeed(value) {
  return value.endsWith('\n') ? value.slice(0, -1) : value;
}

function parseSgrMouse(text) {
  const match = text.match(/^\x1b\[<(\d+);(\d+);(\d+)([mM])/);
  if (!match) return undefined;

  const code = Number.parseInt(match[1], 10);
  const x = Number.parseInt(match[2], 10);
  const y = Number.parseInt(match[3], 10);
  const final = match[4];
  const lowButton = code & 0b11;
  const drag = (code & 32) !== 0;
  const wheel = (code & 64) !== 0;

  let button = ['left', 'middle', 'right', 'none'][lowButton] || 'none';
  let action = final === 'm' || lowButton === 3 ? 'release' : drag ? 'drag' : 'press';
  if (wheel) {
    button = lowButton === 0 ? 'wheelUp' : lowButton === 1 ? 'wheelDown' : 'wheel';
    action = 'wheel';
  }

  return {
    event: {
      action,
      button,
      rawButton: code,
      type: 'mouse',
      x,
      y
    },
    length: match[0].length
  };
}

function isPotentialSgrMousePrefix(text) {
  if (text === '\x1b') return false;
  return /^\x1b(?:\[|\[<\d*(?:;\d*){0,2})?$/.test(text);
}

const TERMINAL_KEY_SEQUENCES = new Map([
  ['\x1b[A', 'ArrowUp'],
  ['\x1b[B', 'ArrowDown'],
  ['\x1b[C', 'ArrowRight'],
  ['\x1b[D', 'ArrowLeft'],
  ['\x1b[H', 'Home'],
  ['\x1b[F', 'End'],
  ['\x1bOH', 'Home'],
  ['\x1bOF', 'End'],
  ['\x1b[1~', 'Home'],
  ['\x1b[4~', 'End'],
  ['\x1b[5~', 'PageUp'],
  ['\x1b[6~', 'PageDown'],
  ['\x1b[3~', 'Delete'],
  ['\x1b[Z', 'Shift+Tab']
]);

function parseTerminalKey(text) {
  for (const [sequence, event] of TERMINAL_KEY_SEQUENCES) {
    if (text.startsWith(sequence)) {
      return { event, length: sequence.length };
    }
  }
  return undefined;
}

function isPotentialTerminalKeyPrefix(text) {
  if (text === '\x1b') return false;
  for (const sequence of TERMINAL_KEY_SEQUENCES.keys()) {
    if (sequence.startsWith(text)) return true;
  }
  return false;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
}

export function measuredCellSize({ cols, fallbackHeight = 20, fallbackWidth = 10, height, rows, width }) {
  const colCount = positiveInteger(cols);
  const rowCount = positiveInteger(rows);
  const pixelWidth = positiveInteger(width);
  const pixelHeight = positiveInteger(height);
  if (!colCount || !rowCount || !pixelWidth || !pixelHeight) return undefined;
  const physicalWidth = pixelWidth / colCount;
  const physicalHeight = pixelHeight / rowCount;
  const pixelRatio = inferCellPixelRatio({
    fallbackHeight,
    fallbackWidth,
    physicalHeight,
    physicalWidth
  });
  return {
    height: Math.max(1, physicalHeight / pixelRatio),
    physicalHeight,
    physicalWidth,
    pixelRatio,
    width: Math.max(1, physicalWidth / pixelRatio)
  };
}

function inferCellPixelRatio({ fallbackHeight, fallbackWidth, physicalHeight, physicalWidth }) {
  const widthRatio = physicalWidth / (positiveInteger(fallbackWidth) || 10);
  const heightRatio = physicalHeight / (positiveInteger(fallbackHeight) || 20);
  const ratio = Math.max(widthRatio, heightRatio);
  if (ratio < 1.5) return 1;
  return Math.max(1, Math.min(4, Math.round(ratio)));
}
