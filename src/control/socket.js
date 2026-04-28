import { mkdirSync, unlinkSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { errorMessage } from "../utils.js";

const MAX_CONTROL_REQUEST_BYTES = 1024 * 1024;

/**
 * Common fields returned by a control command handler.
 *
 * @typedef {object} ControlCommandResult
 * @property {string} [message]
 * @property {string} [output]
 * @property {string} [panelText]
 * @property {string} [url]
 */

/**
 * @callback ControlCommandHandler
 * @param {string} command
 * @returns {ControlCommandResult|Promise<ControlCommandResult>}
 */

/**
 * @typedef {object} ControlServerOptions
 * @property {ControlCommandHandler} onCommand
 * @property {string} sessionName
 * @property {string} [socketPath]
 */

/**
 * @typedef {object} ControlServerHandle
 * @property {string} path
 * @property {() => Promise<void>} close
 */

/**
 * @typedef {object} SendControlCommandOptions
 * @property {string} command
 * @property {string} sessionName
 * @property {string} [socketPath]
 * @property {number} [timeoutMs]
 */

/**
 * @typedef {object} ControlResponse
 * @property {boolean} ok
 * @property {string} [error]
 * @property {string} [message]
 * @property {string} [output]
 * @property {string} [panelText]
 * @property {string} [url]
 */

/**
 * Parsed options for `term-browser cmd`.
 *
 * @typedef {object} ControlCliOptions
 * @property {string[]} commandArgs
 * @property {boolean} help
 * @property {boolean} json
 * @property {string} sessionName
 * @property {string} socketPath
 * @property {number} timeoutMs
 */

/**
 * @param {string} sessionName
 * @param {string} [explicitPath]
 * @returns {string}
 */
export function controlSocketPath(sessionName, explicitPath = "") {
  if (explicitPath) return explicitPath;

  const uid = typeof process.getuid === "function" ? process.getuid() : "user";
  const root = process.env.XDG_RUNTIME_DIR || path.join(os.tmpdir(), `term-browser-${uid}`);
  const session = sanitizeSessionName(sessionName);
  return path.join(root, "term-browser", `${session}.sock`);
}

/**
 * @param {ControlServerOptions} options
 * @returns {Promise<ControlServerHandle>}
 */
export async function createControlServer({ onCommand, sessionName, socketPath }) {
  const resolvedSocketPath = controlSocketPath(sessionName, socketPath);
  mkdirSync(path.dirname(resolvedSocketPath), { recursive: true, mode: 0o700 });
  await removeStaleSocket(resolvedSocketPath);

  const server = net.createServer((socket) => {
    let input = "";
    let handled = false;
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      input += chunk;
      if (Buffer.byteLength(input, "utf8") > MAX_CONTROL_REQUEST_BYTES) {
        socket.end(JSON.stringify({ ok: false, error: "control request is too large" }) + "\n");
        handled = true;
        return;
      }
      if (input.includes("\n")) {
        respond();
      }
    });
    socket.on("end", () => {
      if (input.trim()) respond();
    });

    /**
     * @returns {Promise<void>}
     */
    async function respond() {
      if (handled) return;
      handled = true;
      try {
        const request = JSON.parse(input || "{}");
        const response = await onCommand(String(request.command || ""));
        socket.end(JSON.stringify({ ok: true, ...response }) + "\n");
      } catch (error) {
        socket.end(JSON.stringify({ ok: false, error: errorMessage(error) }) + "\n");
      }
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(resolvedSocketPath, () => {
      server.off("error", reject);
      resolve();
    });
  });

  return {
    path: resolvedSocketPath,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }).catch((error) => {
        if (error?.code !== "ERR_SERVER_NOT_RUNNING") throw error;
      });
      try {
        unlinkSync(resolvedSocketPath);
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    },
  };
}

/**
 * @param {SendControlCommandOptions} options
 * @returns {Promise<ControlResponse>}
 */
export async function sendControlCommand({ command, sessionName, socketPath, timeoutMs = 5000 }) {
  const resolvedSocketPath = controlSocketPath(sessionName, socketPath);
  const payload = JSON.stringify({ command }) + "\n";

  return await new Promise((resolve, reject) => {
    const socket = net.createConnection(resolvedSocketPath);
    let output = "";
    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      socket.destroy();
      reject(new Error(`term-browser control command timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const finish = (callback) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      callback();
    };

    socket.setEncoding("utf8");
    socket.on("connect", () => {
      socket.write(payload);
    });
    socket.on("data", (chunk) => {
      output += chunk;
    });
    socket.on("error", (error) => {
      finish(() => reject(error));
    });
    socket.on("end", () => {
      finish(() => {
        try {
          const response = JSON.parse(output.trim() || "{}");
          if (!response.ok) {
            reject(new Error(response.error || "term-browser control command failed"));
          } else {
            resolve(response);
          }
        } catch (error) {
          reject(new Error(`invalid term-browser control response: ${errorMessage(error)}`));
        }
      });
    });
  });
}

/**
 * @param {string[]} argv
 * @returns {ControlCliOptions}
 */
export function parseControlArgs(argv) {
  /** @type {ControlCliOptions} */
  const options = {
    commandArgs: [],
    help: false,
    json: false,
    sessionName: process.env.TERM_BROWSER_SESSION || "term-browser",
    socketPath: "",
    timeoutMs: 5000,
  };

  for (let index = 0; index < argv.length; ) {
    const arg = argv[index];

    if (arg === "--") {
      options.commandArgs = argv.slice(index + 1);
      break;
    }
    if (arg === "-h" || arg === "--help") {
      options.help = true;
      index += 1;
      continue;
    }
    if (arg === "--json") {
      options.json = true;
      index += 1;
      continue;
    }
    if (arg === "-s" || arg === "--session") {
      options.sessionName = readControlValue(argv, index, arg);
      index += 2;
      continue;
    }
    if (arg.startsWith("-s=")) {
      options.sessionName = arg.slice(3);
      index += 1;
      continue;
    }
    if (arg.startsWith("--session=")) {
      options.sessionName = arg.slice("--session=".length);
      index += 1;
      continue;
    }
    if (arg === "--socket") {
      options.socketPath = readControlValue(argv, index, arg);
      index += 2;
      continue;
    }
    if (arg.startsWith("--socket=")) {
      options.socketPath = arg.slice("--socket=".length);
      index += 1;
      continue;
    }
    if (arg === "--timeout") {
      options.timeoutMs = parseControlTimeout(readControlValue(argv, index, arg));
      index += 2;
      continue;
    }
    if (arg.startsWith("--timeout=")) {
      options.timeoutMs = parseControlTimeout(arg.slice("--timeout=".length));
      index += 1;
      continue;
    }

    options.commandArgs = argv.slice(index);
    break;
  }

  if (!options.sessionName.trim()) {
    throw new Error("--session must not be empty");
  }
  if (options.commandArgs.length === 0 && !options.help) {
    throw new Error("cmd needs a command");
  }
  return options;
}

/**
 * @param {string[]} args
 * @returns {string}
 */
export function controlCommandFromArgs(args) {
  return args.map(quoteCommandArg).join(" ");
}

/**
 * @returns {string}
 */
export function controlUsage() {
  return `Usage:
  term-browser cmd [options] <command> [args...]

Options:
  -s, --session <name>       term-browser session name. Default: term-browser.
  --socket <path>            Control socket path.
  --timeout <ms>             Command timeout. Default: 5000.
  --json                     Print the full JSON response.
  -h, --help                 Show this help.

Examples:
  bin/term-browser cmd --session tb snapshot --boxes
  bin/term-browser cmd -s=tb click e5
  bin/term-browser cmd -s=tb fill e8 "search text" --submit
`;
}

/**
 * @param {string} sessionName
 * @returns {string}
 */
function sanitizeSessionName(sessionName) {
  const value = String(sessionName || "")
    .trim()
    .replace(/[^A-Za-z0-9_.-]/g, "_");
  return value || "term-browser";
}

/**
 * @param {string} value
 * @returns {string}
 */
function quoteCommandArg(value) {
  const text = String(value);
  if (text && !/[\s"'\\]/.test(text)) return text;
  return JSON.stringify(text);
}

/**
 * @param {string[]} argv
 * @param {number} index
 * @param {string} optionName
 * @returns {string}
 */
function readControlValue(argv, index, optionName) {
  if (index + 1 >= argv.length) {
    throw new Error(`${optionName} needs a value`);
  }
  return argv[index + 1];
}

/**
 * @param {string} value
 * @returns {number}
 */
function parseControlTimeout(value) {
  if (!/^[0-9]+$/.test(value) || Number.parseInt(value, 10) <= 0) {
    throw new Error("--timeout must be a positive integer");
  }
  return Number.parseInt(value, 10);
}

/**
 * @param {string} socketPath
 * @returns {Promise<void>}
 */
async function removeStaleSocket(socketPath) {
  const probe = net.createConnection(socketPath);
  const active = await new Promise((resolve) => {
    probe.once("connect", () => {
      probe.end();
      resolve(true);
    });
    probe.once("error", () => resolve(false));
  });
  if (active) {
    throw new Error(`term-browser control socket is already in use: ${socketPath}`);
  }
  try {
    unlinkSync(socketPath);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}
