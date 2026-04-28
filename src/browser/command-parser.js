/**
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

/**
 * @param {string} command
 * @returns {[string, string]}
 */
export function splitCommand(command) {
  const match = command.match(/^(\S+)(?:\s+([\s\S]*))?$/);
  return match ? [match[1], match[2] || ""] : ["", ""];
}

/**
 * @param {string} source
 * @returns {string[]}
 */
export function parseCommandArgs(source) {
  const args = [];
  let current = "";
  let quote = "";
  let escaping = false;

  for (const char of source) {
    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }
    if (char === "\\") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (char === quote) {
        quote = "";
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
        current = "";
      }
      continue;
    }
    current += char;
  }

  if (escaping) current += "\\";
  if (quote) throw new Error(`unterminated ${quote} quote`);
  if (current) args.push(current);
  return args;
}

/**
 * @param {string} source
 * @returns {SnapshotCommand}
 */
export function parseSnapshotCommand(source) {
  const tokens = parseCommandArgs(source);
  const options = { boxes: false, depth: undefined, target: "" };
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "--boxes") {
      options.boxes = true;
    } else if (token === "--depth") {
      index += 1;
      options.depth = parseNonNegativeCommandInteger(tokens[index], "--depth");
    } else if (token.startsWith("--depth=")) {
      options.depth = parseNonNegativeCommandInteger(token.slice("--depth=".length), "--depth");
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
export function parseTargetButtonCommand(source, commandName) {
  const tokens = parseCommandArgs(source);
  if (tokens.length === 0) {
    throw new Error(`usage: ${commandName} <target|x,y|x y> [button]`);
  }
  if (tokens.length >= 2 && isNumericToken(tokens[0]) && isNumericToken(tokens[1])) {
    return {
      button: tokens[2] || "left",
      target: `${tokens[0]} ${tokens[1]}`,
    };
  }
  return {
    button: tokens[1] || "left",
    target: tokens[0],
  };
}

/**
 * @param {string} source
 * @returns {FillCommand}
 */
export function parseFillCommand(source) {
  const tokens = parseCommandArgs(source);
  if (tokens.length < 2) {
    throw new Error("usage: fill <target> <text> [--submit]");
  }
  const [target, ...rest] = tokens;
  let submit = false;
  const textTokens = [];
  for (const token of rest) {
    if (token === "--submit") {
      submit = true;
    } else {
      textTokens.push(token);
    }
  }
  const text = textTokens.join(" ");
  if (!text) throw new Error("usage: fill <target> <text> [--submit]");
  return { submit, target, text };
}

/**
 * @param {string} source
 * @returns {MouseWheelCommand}
 */
export function parseMouseWheelCommand(source) {
  const tokens = parseCommandArgs(source);
  if (tokens.length === 1 && /^-?\d+$/.test(tokens[0])) {
    return { deltaX: 0, deltaY: Number.parseInt(tokens[0], 10) };
  }
  if (tokens.length >= 2 && /^-?\d+$/.test(tokens[0]) && /^-?\d+$/.test(tokens[1])) {
    return {
      deltaX: Number.parseInt(tokens[0], 10),
      deltaY: Number.parseInt(tokens[1], 10),
    };
  }
  throw new Error("usage: mousewheel <dx> <dy>");
}

/**
 * @param {string} source
 * @returns {number}
 */
export function parseZoomCommand(source) {
  const value = source.trim();
  if (!value) throw new Error("usage: zoom <factor|percent>");
  const match = value.match(/^([0-9]+(?:\.[0-9]+)?)(%)?$/);
  if (!match) throw new Error("usage: zoom <factor|percent>");
  const number = Number.parseFloat(match[1]);
  const zoom = match[2] ? number / 100 : number;
  if (!Number.isFinite(zoom) || zoom <= 0) throw new Error("zoom must be positive");
  return zoom;
}

/**
 * @param {number} value
 * @returns {string}
 */
export function formatZoom(value) {
  return `${Math.round(value * 100)}%`;
}

/**
 * @param {string} source
 * @param {string} usageText
 * @returns {string}
 */
export function requiredSingleArg(source, usageText) {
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
  if (!/^[0-9]+$/.test(String(value || ""))) {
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
