import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { errorMessage, isRecord, validateStringArrayProperty } from "../utils.js";

const DEFAULT_CHROMIUM_ARGS = ["--no-sandbox", "--disable-dev-shm-usage"];

/**
 * @typedef {object} BrowserLaunchOptions
 * @property {string} [browserChannel] Playwright browser channel, such as "chrome".
 * @property {Record<string, unknown>} [browserLaunchOptions] Extra Chromium launch options.
 * @property {string} [browserPath] Chromium/Chrome executable path.
 * @property {number} [deviceScaleFactor=1] Device scale factor for the Playwright context.
 * @property {boolean} [headless=true] Whether Chromium should run headless.
 * @property {string} [playwrightPackage='playwright-core'] Package or module path that exports a Playwright-compatible chromium object.
 * @property {string} [locale] Browser locale.
 * @property {string} [profileDir] Persistent browser profile directory.
 * @property {string} [timezone] Browser time zone id.
 *
 * @typedef {object} BrowserLaunchConfig
 * @property {string} browserChannel Playwright browser channel, such as "chrome".
 * @property {Record<string, unknown>} browserLaunchOptions Extra Chromium launch options.
 * @property {string} browserPath Chromium/Chrome executable path.
 * @property {import('playwright-core').BrowserType} chromium Playwright-compatible Chromium browser type.
 * @property {number} [deviceScaleFactor=1] Device scale factor for the Playwright context.
 * @property {boolean} headless Whether Chromium should run headless.
 * @property {string} locale Browser locale.
 * @property {string} profileDir Persistent browser profile directory.
 * @property {string} timezoneId Browser time zone id.
 *
 * @typedef {object} BrowserSession
 * @property {import('playwright-core').Browser|undefined} browser
 * @property {import('playwright-core').BrowserContext} context
 * @property {import('playwright-core').Page} page
 */

/**
 * @param {BrowserLaunchOptions} [options]
 * @param {string} [cwd]
 * @returns {Promise<BrowserLaunchConfig>}
 */
export async function createBrowserLaunchConfig(options = {}, cwd = process.cwd()) {
  const browserChannel = options.browserChannel || "";
  const explicitBrowserPath = resolveUserPath(options.browserPath || "", cwd);
  if (explicitBrowserPath && !isExecutable(explicitBrowserPath)) {
    throw new Error(`browser executable is not executable: ${explicitBrowserPath}`);
  }

  const browserPath = browserChannel ? "" : findChromiumExecutable(explicitBrowserPath);
  if (!browserChannel && !browserPath) {
    throw new Error(
      "no Chromium/Chrome executable found. Install Playwright browsers or set CHROME_PATH.",
    );
  }

  return {
    browserChannel,
    browserLaunchOptions: normalizeBrowserLaunchOptions(options.browserLaunchOptions || {}),
    browserPath,
    chromium: await loadChromium(options.playwrightPackage || "playwright-core", cwd),
    deviceScaleFactor: options.deviceScaleFactor || 1,
    headless: options.headless !== false,
    locale: options.locale || systemLocale(),
    profileDir: resolveUserPath(options.profileDir || "", cwd),
    timezoneId: options.timezone || systemTimeZone(),
  };
}

/**
 * @param {BrowserLaunchConfig} config
 * @returns {Promise<BrowserSession>}
 */
export async function launchBrowser(config) {
  try {
    if (config.profileDir) {
      const context = await config.chromium.launchPersistentContext(config.profileDir, {
        ...launchOptions(config),
        ...contextOptions(config),
      });
      return {
        browser: context.browser() || undefined,
        context,
        page: context.pages()[0] || (await context.newPage()),
      };
    }

    const browser = await config.chromium.launch(launchOptions(config));
    const context = await browser.newContext(contextOptions(config));
    return {
      browser,
      context,
      page: context.pages()[0] || (await context.newPage()),
    };
  } catch (error) {
    const launchHint = config.browserChannel
      ? `Run \`term-browser install ${config.browserChannel}\`, or use --browser-path, TERM_BROWSER_BROWSER_PATH, CHROME_PATH, or PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to point at an executable.`
      : "Check --browser-path, TERM_BROWSER_BROWSER_PATH, CHROME_PATH, PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, run `term-browser install chromium`, or retry outside a restricted sandbox.";
    throw new Error(
      [
        `failed to launch Chromium${config.browserChannel ? ` channel ${config.browserChannel}` : ` at ${config.browserPath}`}`,
        launchHint,
        `Original error: ${summarizeError(error)}`,
      ].join("\n"),
      { cause: error },
    );
  }
}

/**
 * @param {string} specifier
 * @param {string} cwd
 * @returns {Promise<import('playwright-core').BrowserType>}
 */
async function loadChromium(specifier, cwd) {
  /** @type {unknown} */
  let module;
  try {
    module = await importFromCwd(specifier, cwd);
  } catch (error) {
    throw new Error(`failed to load Playwright package "${specifier}": ${summarizeError(error)}`, {
      cause: error,
    });
  }

  const namespace = /** @type {{ chromium?: unknown, default?: { chromium?: unknown } }} */ (
    module
  );
  const chromium = namespace.chromium || namespace.default?.chromium;
  if (!isChromiumBrowserType(chromium)) {
    throw new Error(`Playwright package "${specifier}" must export a chromium browser type`);
  }
  return chromium;
}

/**
 * @param {string} specifier
 * @param {string} cwd
 * @returns {Promise<unknown>}
 */
async function importFromCwd(specifier, cwd) {
  const requireFromCwd = createRequire(path.join(cwd, "package.json"));
  /** @type {string | undefined} */
  let resolved;
  try {
    resolved = requireFromCwd.resolve(specifier);
  } catch {
    return await import(specifier);
  }
  return await import(pathToFileURL(resolved).href);
}

/**
 * @param {unknown} value
 * @returns {value is import('playwright-core').BrowserType}
 */
function isChromiumBrowserType(value) {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (/** @type {{ launch?: unknown }} */ (value).launch) === "function" &&
    typeof (
      /** @type {{ launchPersistentContext?: unknown }} */ (value).launchPersistentContext
    ) === "function"
  );
}

/**
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
function normalizeBrowserLaunchOptions(value) {
  if (!isRecord(value)) {
    throw new Error("browserLaunchOptions must be an object");
  }

  validateStringArrayProperty(value, "args", "browserLaunchOptions");
  return value;
}

/**
 * @param {BrowserLaunchConfig} config
 * @returns {import('playwright-core').LaunchOptions}
 */
function launchOptions(config) {
  /** @type {import('playwright-core').LaunchOptions} */
  const baseOptions = {
    args: DEFAULT_CHROMIUM_ARGS,
    headless: config.headless,
  };
  const extraOptions = { ...config.browserLaunchOptions };
  const extraArgs = Array.isArray(extraOptions.args) ? extraOptions.args : [];
  delete extraOptions.args;

  /** @type {import('playwright-core').LaunchOptions} */
  const options = {
    ...baseOptions,
    ...extraOptions,
    args: [...baseOptions.args, ...extraArgs],
  };
  if (config.browserChannel) {
    options.channel = config.browserChannel;
  } else {
    options.executablePath = config.browserPath;
  }
  return options;
}

/**
 * @param {BrowserLaunchConfig} config
 * @returns {import('playwright-core').BrowserContextOptions}
 */
function contextOptions(config) {
  /** @type {import('playwright-core').BrowserContextOptions} */
  const options = {
    deviceScaleFactor: config.deviceScaleFactor,
  };
  if (config.locale) options.locale = config.locale;
  if (config.timezoneId) options.timezoneId = config.timezoneId;
  return options;
}

/**
 * @param {string} [explicitPath]
 * @returns {string}
 */
function findChromiumExecutable(explicitPath = "") {
  const explicit = [
    explicitPath,
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    process.env.CHROME_PATH,
  ].filter(Boolean);
  for (const candidate of explicit) {
    if (isExecutable(candidate)) return candidate;
  }

  for (const candidate of playwrightCacheCandidates()) {
    if (isExecutable(candidate)) return candidate;
  }

  for (const command of ["chromium-browser", "chromium", "google-chrome", "chrome"]) {
    const found = spawnSync("command", ["-v", command], {
      encoding: "utf8",
      shell: true,
    });
    const executable = found.stdout.trim();
    if (found.status === 0 && executable && isExecutable(executable)) {
      return executable;
    }
  }

  return "";
}

/**
 * @param {string} value
 * @param {string} cwd
 * @returns {string}
 */
function resolveUserPath(value, cwd) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/")) return path.join(os.homedir(), trimmed.slice(2));
  return path.resolve(cwd, trimmed);
}

/**
 * @returns {string}
 */
function systemLocale() {
  return Intl.DateTimeFormat().resolvedOptions().locale || "";
}

/**
 * @returns {string}
 */
function systemTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
}

/**
 * @returns {string[]}
 */
function playwrightCacheCandidates() {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(os.homedir(), ".cache", "ms-playwright"),
  ].filter(Boolean);

  const candidates = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith("chromium-")) continue;
      const executable = path.join(root, entry.name, "chrome-linux64", "chrome");
      candidates.push(executable);
    }
  }

  return candidates.sort(versionSort).reverse();
}

/**
 * @param {string} left
 * @param {string} right
 * @returns {number}
 */
function versionSort(left, right) {
  const a = Number(left.match(/chromium-(\d+)/)?.[1] || 0);
  const b = Number(right.match(/chromium-(\d+)/)?.[1] || 0);
  return a - b;
}

/**
 * @param {string} candidate
 * @returns {boolean}
 */
function isExecutable(candidate) {
  try {
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function summarizeError(error) {
  const message = errorMessage(error);
  const lines = message
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const summary = [];

  for (const line of lines) {
    if (line.startsWith("<launching>") || line.startsWith("Call log:") || line.startsWith("- ")) {
      continue;
    }
    if (
      line.startsWith("<launched>") ||
      line.includes("[err]") ||
      line.includes("ERROR:") ||
      summary.length === 0
    ) {
      summary.push(line.replace(/\x1b\[[0-9;]*m/g, ""));
    }
    if (summary.length >= 4) break;
  }

  return summary.join("\n") || message.slice(0, 500);
}
