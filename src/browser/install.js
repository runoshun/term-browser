import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";

const require = createRequire(import.meta.url);

/**
 * @typedef {object} InstallOptions
 * @property {string[]} browsers
 * @property {boolean} dryRun
 * @property {boolean} force
 * @property {boolean} help
 * @property {boolean} list
 * @property {boolean} noShell
 * @property {boolean} onlyShell
 * @property {boolean} withDeps
 *
 * @typedef {object} RunInstallOptions
 * @property {NodeJS.WriteStream} [stdout]
 * @property {NodeJS.WriteStream} [stderr]
 */

/**
 * @returns {string}
 */
export function installUsage() {
  return `Usage:
  term-browser install [browser...] [options]

Install browsers through Playwright. With no browser argument, installs chrome.

Browsers:
  chrome, chromium, chromium-headless-shell, firefox, webkit, chrome-beta

Options:
  --with-deps   Install system dependencies for browsers.
  --dry-run     Print what would be installed without installing.
  --list        Print browsers known to this Playwright installation.
  --force       Force reinstall of already installed browsers.
  --only-shell  Only install headless shell when installing chromium.
  --no-shell    Do not install chromium headless shell.
  -h, --help    Show this help.

Examples:
  term-browser install
  term-browser install chrome
  term-browser install chrome --dry-run
`;
}

/**
 * @param {string[]} argv
 * @returns {InstallOptions}
 */
export function parseInstallArgs(argv) {
  /** @type {InstallOptions} */
  const options = {
    browsers: [],
    dryRun: false,
    force: false,
    help: false,
    list: false,
    noShell: false,
    onlyShell: false,
    withDeps: false,
  };

  for (const arg of argv) {
    switch (arg) {
      case "--with-deps":
        options.withDeps = true;
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "--list":
        options.list = true;
        break;
      case "--force":
        options.force = true;
        break;
      case "--only-shell":
        options.onlyShell = true;
        break;
      case "--no-shell":
        options.noShell = true;
        break;
      case "-h":
      case "--help":
        options.help = true;
        break;
      default:
        if (arg.startsWith("-")) {
          throw new Error(`unknown install option: ${arg}`);
        }
        options.browsers.push(arg);
        break;
    }
  }

  return options;
}

/**
 * @param {InstallOptions} options
 * @returns {string[]}
 */
export function buildPlaywrightInstallArgs(options) {
  const args = ["install"];
  if (options.withDeps) args.push("--with-deps");
  if (options.dryRun) args.push("--dry-run");
  if (options.list) args.push("--list");
  if (options.force) args.push("--force");
  if (options.onlyShell) args.push("--only-shell");
  if (options.noShell) args.push("--no-shell");
  if (!options.list) {
    args.push(...(options.browsers.length ? options.browsers : ["chrome"]));
  }
  return args;
}

/**
 * @returns {string}
 */
export function playwrightCliPath() {
  return path.join(path.dirname(require.resolve("playwright-core/package.json")), "cli.js");
}

/**
 * @param {string[]} argv
 * @param {RunInstallOptions} [runOptions]
 * @returns {Promise<number>}
 */
export async function runInstallCli(
  argv,
  { stdout = process.stdout, stderr = process.stderr } = {},
) {
  const options = parseInstallArgs(argv);
  if (options.help) {
    stdout.write(installUsage());
    return 0;
  }

  const args = [playwrightCliPath(), ...buildPlaywrightInstallArgs(options)];
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      stdio: ["ignore", "inherit", "inherit"],
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (signal) {
        stderr.write(`term-browser install: Playwright installer terminated by ${signal}\n`);
        resolve(1);
        return;
      }
      resolve(code || 0);
    });
  });
}
