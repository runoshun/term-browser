import { mkdirSync, unlinkSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { errorMessage } from "../utils.js";

const MAX_CONTROL_REQUEST_BYTES = 1024 * 1024;

export type ControlCommandResult = {
  message?: string | undefined;
  output?: string | undefined;
  panelText?: string | undefined;
  url?: string | undefined;
};

export type ControlCommandHandler = (
  command: string,
) => ControlCommandResult | Promise<ControlCommandResult>;

export type ControlServerOptions = {
  onCommand: ControlCommandHandler;
  sessionName: string;
  socketPath?: string | undefined;
};

export type ControlServerHandle = {
  close: () => Promise<void>;
  path: string;
};

export type SendControlCommandOptions = {
  command: string;
  sessionName: string;
  socketPath?: string | undefined;
  timeoutMs?: number | undefined;
};

export type ControlResponse = {
  error?: string | undefined;
  message?: string | undefined;
  ok: boolean;
  output?: string | undefined;
  panelText?: string | undefined;
  url?: string | undefined;
};

export type ControlCliOptions = {
  commandArgs: string[];
  help: boolean;
  json: boolean;
  sessionName: string;
  socketPath: string;
  timeoutMs: number;
};

export function controlSocketPath(sessionName: string, explicitPath = ""): string {
  if (explicitPath) return explicitPath;

  const uid = typeof process.getuid === "function" ? process.getuid() : "user";
  const root = process.env.XDG_RUNTIME_DIR || path.join(os.tmpdir(), `term-browser-${uid}`);
  const session = sanitizeSessionName(sessionName);
  return path.join(root, "term-browser", `${session}.sock`);
}

export async function createControlServer({
  onCommand,
  sessionName,
  socketPath,
}: ControlServerOptions): Promise<ControlServerHandle> {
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

    async function respond(): Promise<void> {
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

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(resolvedSocketPath, () => {
      server.off("error", reject);
      resolve();
    });
  });

  return {
    path: resolvedSocketPath,
    async close() {
      await new Promise<void>((resolve, reject) => {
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

export async function sendControlCommand({
  command,
  sessionName,
  socketPath,
  timeoutMs = 5000,
}: SendControlCommandOptions): Promise<ControlResponse> {
  const resolvedSocketPath = controlSocketPath(sessionName, socketPath);
  const payload = JSON.stringify({ command }) + "\n";

  return await new Promise<ControlResponse>((resolve, reject) => {
    const socket = net.createConnection(resolvedSocketPath);
    let output = "";
    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      socket.destroy();
      reject(new Error(`term-browser control command timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const finish = (callback: () => void) => {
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

export function parseControlArgs(argv: string[]): ControlCliOptions {
  const options: ControlCliOptions = {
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

export function controlCommandFromArgs(args: string[]): string {
  return args.map(quoteCommandArg).join(" ");
}

export function controlUsage(): string {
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

function sanitizeSessionName(sessionName: string): string {
  const value = String(sessionName || "")
    .trim()
    .replace(/[^A-Za-z0-9_.-]/g, "_");
  return value || "term-browser";
}

function quoteCommandArg(value: string): string {
  const text = String(value);
  if (text && !/[\s"'\\]/.test(text)) return text;
  return JSON.stringify(text);
}

function readControlValue(argv: string[], index: number, optionName: string): string {
  if (index + 1 >= argv.length) {
    throw new Error(`${optionName} needs a value`);
  }
  return argv[index + 1];
}

function parseControlTimeout(value: string): number {
  if (!/^[0-9]+$/.test(value) || Number.parseInt(value, 10) <= 0) {
    throw new Error("--timeout must be a positive integer");
  }
  return Number.parseInt(value, 10);
}

async function removeStaleSocket(socketPath: string): Promise<void> {
  const probe = net.createConnection(socketPath);
  const active = await new Promise<boolean>((resolve) => {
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
