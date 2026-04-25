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
    }
  }

  stop() {
    this.resolvePending('');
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
    const cellWidth = cell.width || 10;
    const cellHeight = cell.height || 20;
    const imageRows = rowCount > reservedRows + 4 ? rowCount - reservedRows : rowCount;
    this.width = colCount;
    return {
      cellHeight,
      cellWidth,
      cols: colCount,
      imageRows,
      rows: rowCount,
      viewportHeight: imageRows * cellHeight,
      viewportWidth: colCount * cellWidth
    };
  }

  render(imageOutput, status, footer) {
    if (!this.isTerminalDisplay) return;
    if (this.clearEachFrame) {
      this.output.write('\x1b[H\x1b[2J');
    } else {
      this.output.write('\x1b[H');
    }
    this.output.write(`\x1b[2K${status}\n`);
    this.output.write(imageOutput);
    if (!imageOutput.endsWith('\n')) this.output.write('\n');
    this.output.write('\x1b[J');
    const row = positiveInteger(this.output.rows) || 24;
    this.output.write(`\x1b[${row};1H\x1b[2K${footer}`);
  }

  async prompt(label) {
    if (!this.isTerminalDisplay || !this.activeInput) return '';
    if (this.rawModeActive) {
      this.activeInput.off('data', this.onData);
      this.activeInput.setRawMode(false);
      this.rawModeActive = false;
    }

    const row = positiveInteger(this.output.rows) || 24;
    this.output.write(`\x1b[${row};1H\x1b[2K${label}`);
    this.output.write('\x1b[?25h');
    const readline = createInterface({ input: this.activeInput, output: this.output, terminal: true });
    let answer = '';
    try {
      answer = await readline.question('');
    } finally {
      readline.close();
      this.output.write('\x1b[?25l');
      this.activeInput.setRawMode(true);
      this.activeInput.resume();
      this.activeInput.on('data', this.onData);
      this.rawModeActive = true;
    }
    return answer;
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
    const text = chunk.toString('utf8');
    for (const char of text) {
      if (this.pendingReads.length > 0) {
        const pending = this.pendingReads.shift();
        clearTimeout(pending.timer);
        pending.resolve(char);
      } else {
        this.keyQueue.push(char);
      }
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
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
}
