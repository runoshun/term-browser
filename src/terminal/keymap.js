export const NORMAL_MODE_PASS_THROUGH_KEYS = new Set([
  "Enter",
  "Space",
  "Escape",
  "Backspace",
  "Delete",
]);

/**
 * @param {string} key
 * @returns {string}
 */
export function browserKeyForTerminalInput(key) {
  switch (key) {
    case "\r":
    case "\n":
      return "Enter";
    case " ":
      return "Space";
    case "\x1b":
    case "Escape":
      return "Escape";
    case "\b":
    case "\x7f":
    case "Backspace":
      return "Backspace";
    case "Delete":
      return "Delete";
    case "\t":
    case "Tab":
      return "Tab";
    case "ArrowUp":
    case "ArrowDown":
    case "ArrowLeft":
    case "ArrowRight":
    case "Home":
    case "End":
    case "PageUp":
    case "PageDown":
      return key;
    default:
      return "";
  }
}

/**
 * @param {unknown} key
 * @returns {boolean}
 */
export function isTextInputKey(key) {
  return typeof key === "string" && key.length === 1 && key >= " " && key !== "\x7f";
}
