export type SnapshotCommand = {
  boxes: boolean;
  depth: number | undefined;
  target: string;
};

export type TargetButtonCommand = {
  button: string;
  target: string;
};

export type FillCommand = {
  submit: boolean;
  target: string;
  text: string;
};

export type MouseWheelCommand = {
  deltaX: number;
  deltaY: number;
};

export function splitCommand(command: string): [string, string] {
  const match = command.match(/^(\S+)(?:\s+([\s\S]*))?$/);
  return match ? [match[1], match[2] || ""] : ["", ""];
}

export function parseCommandArgs(source: string): string[] {
  const args: string[] = [];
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

export function parseSnapshotCommand(source: string): SnapshotCommand {
  const tokens = parseCommandArgs(source);
  const options: SnapshotCommand = { boxes: false, depth: undefined, target: "" };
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

export function parseTargetButtonCommand(source: string, commandName: string): TargetButtonCommand {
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

export function parseFillCommand(source: string): FillCommand {
  const tokens = parseCommandArgs(source);
  if (tokens.length < 2) {
    throw new Error("usage: fill <target> <text> [--submit]");
  }
  const [target, ...rest] = tokens;
  let submit = false;
  const textTokens: string[] = [];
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

export function parseMouseWheelCommand(source: string): MouseWheelCommand {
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

export function parseZoomCommand(source: string): number {
  const value = source.trim();
  if (!value) throw new Error("usage: zoom <factor|percent>");
  const match = value.match(/^([0-9]+(?:\.[0-9]+)?)(%)?$/);
  if (!match) throw new Error("usage: zoom <factor|percent>");
  const number = Number.parseFloat(match[1]);
  const zoom = match[2] ? number / 100 : number;
  if (!Number.isFinite(zoom) || zoom <= 0) throw new Error("zoom must be positive");
  return zoom;
}

export function formatZoom(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function requiredSingleArg(source: string, usageText: string): string {
  const tokens = parseCommandArgs(source);
  if (tokens.length !== 1) throw new Error(`usage: ${usageText}`);
  return tokens[0];
}

function parseNonNegativeCommandInteger(value: string | undefined, optionName: string): number {
  if (!/^[0-9]+$/.test(String(value || ""))) {
    throw new Error(`${optionName} must be a non-negative integer`);
  }
  return Number.parseInt(value, 10);
}

function isNumericToken(value: string): boolean {
  return /^-?\d+(?:\.\d+)?$/.test(value);
}
