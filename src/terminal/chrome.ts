import { fitText } from "../utils.js";

/**
 * @typedef {'back' | 'forward' | 'address' | ''} HeaderAction
 *
 * @typedef {object} AddressEdit
 * @property {number} cursor
 * @property {string} text
 *
 * @typedef {object} TextPanelLayout
 * @property {number} cols
 * @property {number} imageRows
 *
 * @typedef {object} TerminalCellPoint
 * @property {number} x
 * @property {number} y
 *
 * @typedef {object} BrowserPoint
 * @property {number} x
 * @property {number} y
 *
 * @typedef {object} MouseFrame
 * @property {object} layout
 * @property {number} layout.cols
 * @property {number} layout.headerRows
 * @property {number} layout.imageRows
 * @property {number} layout.imageTop
 * @property {number} layout.viewportHeight
 * @property {number} layout.viewportWidth
 */

const RESET = "\x1b[0m";
const STYLE = {
  address: "\x1b[48;5;236m\x1b[38;5;252m",
  addressEditing: "\x1b[48;5;238m\x1b[38;5;255m",
  addressCursor: "\x1b[48;5;250m\x1b[38;5;16m",
  button: "\x1b[48;5;24m\x1b[38;5;255m",
  footer: "\x1b[48;5;235m\x1b[38;5;250m",
  footerMessage: "\x1b[48;5;235m\x1b[38;5;228m",
  inputMode: "\x1b[48;5;136m\x1b[38;5;16m",
  loading: "\x1b[48;5;236m\x1b[38;5;81m",
  normalMode: "\x1b[48;5;28m\x1b[38;5;255m",
  spacer: "\x1b[48;5;235m\x1b[38;5;250m",
};

const HEADER_BACK = { end: 3, start: 0 };
const HEADER_FORWARD = { end: 7, start: 4 };
const HEADER_ADDRESS_START = 8;
const LOADING_SPINNER = ["-", "\\", "|", "/"];

/**
 * @param {string} text
 * @param {TextPanelLayout} layout
 * @returns {string}
 */
export function formatTextPanel(text, layout) {
  const lines = String(text).split("\n");
  const visibleLines = lines.slice(0, layout.imageRows);
  if (lines.length > layout.imageRows && visibleLines.length > 0) {
    visibleLines[visibleLines.length - 1] = "...";
  }
  return (
    visibleLines.map((line) => fitText(line, layout.cols).padEnd(layout.cols, " ")).join("\n") +
    "\n"
  );
}

/**
 * @param {object} options
 * @param {AddressEdit | undefined} [options.addressEdit]
 * @param {number} [options.frameNumber]
 * @param {boolean} [options.loading]
 * @param {string} [options.pageUrl]
 * @param {number} options.width
 * @returns {string}
 */
export function formatHeader({
  addressEdit = undefined,
  frameNumber = 0,
  loading = false,
  pageUrl = "",
  width,
}) {
  const cols = Math.max(0, width);
  if (cols === 0) return "";

  let output = "";
  output += styledSegment(" < ", Math.min(3, cols), STYLE.button);
  output += styledSegment(" ", clamp(cols - outputVisibleWidth(output), 0, 1), STYLE.spacer);
  output += styledSegment(" > ", clamp(cols - outputVisibleWidth(output), 0, 3), STYLE.button);
  output += styledSegment(" ", clamp(cols - outputVisibleWidth(output), 0, 1), STYLE.spacer);

  const loadingWidth = loading && cols - outputVisibleWidth(output) > 0 ? 2 : 0;
  const addressWidth = cols - outputVisibleWidth(output) - loadingWidth;
  if (addressWidth > 0) {
    output += addressEdit
      ? formatEditableAddress(addressEdit, addressWidth)
      : styledSegment(` ${pageUrl || "about:blank"}`, addressWidth, STYLE.address);
  }
  if (loadingWidth > 0) {
    const spinner = LOADING_SPINNER[Math.abs(frameNumber) % LOADING_SPINNER.length];
    output += styledSegment(spinner, loadingWidth, STYLE.loading);
  }
  return output;
}

/**
 * @param {object} options
 * @param {boolean} [options.addressEditing]
 * @param {boolean} [options.inputMode]
 * @param {string} [options.message]
 * @param {number} options.width
 * @returns {string}
 */
export function formatFooter({ addressEditing = false, inputMode = false, message = "", width }) {
  const cols = Math.max(0, width);
  if (cols === 0) return "";

  const mode = addressEditing ? "ADDRESS" : inputMode ? "INPUT" : "NORMAL";
  const modeText = `[${mode}]`;
  const body = message || keyGuide({ addressEditing, inputMode });
  const bodyStyle = message ? STYLE.footerMessage : STYLE.footer;
  const modeStyle = addressEditing
    ? STYLE.addressCursor
    : inputMode
      ? STYLE.inputMode
      : STYLE.normalMode;
  const modeWidth = Math.min(modeText.length, cols);
  let output = styledSegment(modeText, modeWidth, modeStyle);
  const restWidth = cols - outputVisibleWidth(output);
  if (restWidth > 0) {
    output += styledSegment(` ${body}`, restWidth, bodyStyle);
  }
  return output;
}

/**
 * @param {Date} date
 * @returns {string}
 */
export function timeOnly(date) {
  return date.toTimeString().slice(0, 8);
}

/**
 * @param {TerminalCellPoint} mouse
 * @param {MouseFrame} frame
 * @returns {HeaderAction}
 */
export function headerActionFromMouse(mouse, frame) {
  const { layout } = frame;
  if ((layout.headerRows || 0) < 1 || mouse.y !== 1) return "";
  const col = mouse.x - 1;
  if (col < 0 || col >= layout.cols) return "";
  if (col >= HEADER_BACK.start && col < HEADER_BACK.end) return "back";
  if (col >= HEADER_FORWARD.start && col < HEADER_FORWARD.end) return "forward";
  if (col >= HEADER_ADDRESS_START && col < layout.cols) return "address";
  return "";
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
    x: clamp(
      Math.floor(((col + 0.5) / layout.cols) * layout.viewportWidth),
      0,
      layout.viewportWidth - 1,
    ),
    y: clamp(
      Math.floor(((row + 0.5) / layout.imageRows) * layout.viewportHeight),
      0,
      layout.viewportHeight - 1,
    ),
  };
}

/**
 * @param {{ addressEditing?: boolean, inputMode?: boolean }} [options]
 * @returns {string}
 */
function keyGuide({ addressEditing = false, inputMode = false } = {}) {
  if (addressEditing) {
    return "edit address | Enter open | Esc cancel | arrows move | C-u clear";
  }
  if (inputMode) {
    return "type page | Esc pass+normal | Enter/Space/Backspace/Delete pass";
  }
  return "i input | j/k/h/l scroll | g/G top/bottom | C-f/C-b half | </> nav | +/-/0 zoom | o address | C-c/q quit";
}

/**
 * @param {AddressEdit} addressEdit
 * @param {number} width
 * @returns {string}
 */
function formatEditableAddress(addressEdit, width) {
  if (width <= 0) return "";
  const cursor = clamp(addressEdit.cursor, 0, addressEdit.text.length);
  const text = ` ${addressEdit.text}`;
  const cursorIndex = cursor + 1;
  const visibleStart = Math.max(0, cursorIndex - width + 1);
  const visibleText = text.slice(visibleStart, visibleStart + width);
  const localCursor = clamp(cursorIndex - visibleStart, 0, Math.max(0, width - 1));
  const before = visibleText.slice(0, localCursor).padEnd(localCursor, " ");
  const cursorChar = visibleText[localCursor] || " ";
  const after = visibleText.slice(localCursor + 1);
  const tailWidth = Math.max(0, width - before.length - 1);
  return `${STYLE.addressEditing}${before}${RESET}${STYLE.addressCursor}${cursorChar}${RESET}${STYLE.addressEditing}${after.padEnd(tailWidth, " ")}${RESET}`;
}

/**
 * @param {string} text
 * @param {number} width
 * @param {string} style
 * @returns {string}
 */
function styledSegment(text, width, style) {
  if (width <= 0) return "";
  return `${style}${clipText(text, width).padEnd(width, " ")}${RESET}`;
}

/**
 * @param {string} text
 * @returns {number}
 */
function outputVisibleWidth(text) {
  return text.replace(/\x1b\[[0-9;]*m/g, "").length;
}

/**
 * @param {string} text
 * @param {number} width
 * @returns {string}
 */
function clipText(text, width) {
  if (width <= 0) return "";
  if (text.length <= width) return text;
  if (width > 3) return `${text.slice(0, width - 3)}...`;
  return text.slice(0, width);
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
