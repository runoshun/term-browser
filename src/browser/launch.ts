import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  BrowserType,
  LaunchOptions,
  Page,
} from "playwright-core";
import { errorMessage, isRecord, validateStringArrayProperty } from "../utils.js";

const DEFAULT_CHROMIUM_ARGS = ["--no-sandbox", "--disable-dev-shm-usage"];

export type BrowserLaunchOptions = {
  browserChannel?: string | undefined;
  browserLaunchOptions?: Record<string, unknown> | undefined;
  browserPath?: string | undefined;
  deviceScaleFactor?: number | undefined;
  headless?: boolean | undefined;
  locale?: string | undefined;
  playwrightPackage?: string | undefined;
  profileDir?: string | undefined;
  timezone?: string | undefined;
};

export type BrowserLaunchConfig = {
  browserChannel: string;
  browserLaunchOptions: Record<string, unknown>;
  browserPath: string;
  chromium: BrowserType;
  deviceScaleFactor: number;
  headless: boolean;
  locale: string;
  profileDir: string;
  timezoneId: string;
};

export type BrowserSession = {
  browser: Browser | undefined;
  context: BrowserContext;
  page: Page;
};

export async function createBrowserLaunchConfig(
  options: BrowserLaunchOptions = {},
  cwd = process.cwd(),
): Promise<BrowserLaunchConfig> {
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

export async function launchBrowser(config: BrowserLaunchConfig): Promise<BrowserSession> {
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

async function loadChromium(specifier: string, cwd: string): Promise<BrowserType> {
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

async function importFromCwd(specifier: string, cwd: string): Promise<unknown> {
  const requireFromCwd = createRequire(path.join(cwd, "package.json"));
  let resolved: string | undefined;
  try {
    resolved = requireFromCwd.resolve(specifier);
  } catch {
    return await import(specifier);
  }
  return await import(pathToFileURL(resolved).href);
}

function isChromiumBrowserType(value: unknown): value is BrowserType {
  const candidate = value as { launch?: unknown; launchPersistentContext?: unknown };
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof candidate.launch === "function" &&
    typeof candidate.launchPersistentContext === "function"
  );
}

function normalizeBrowserLaunchOptions(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error("browserLaunchOptions must be an object");
  }

  validateStringArrayProperty(value, "args", "browserLaunchOptions");
  return value;
}

function launchOptions(config: BrowserLaunchConfig): LaunchOptions {
  const baseOptions: LaunchOptions = {
    args: DEFAULT_CHROMIUM_ARGS,
    headless: config.headless,
  };
  const extraOptions = { ...config.browserLaunchOptions };
  const extraArgs = Array.isArray(extraOptions.args) ? extraOptions.args : [];
  delete extraOptions.args;

  const options: LaunchOptions = {
    ...baseOptions,
    ...extraOptions,
    args: [...(baseOptions.args || []), ...extraArgs.map(String)],
  };
  if (config.browserChannel) {
    options.channel = config.browserChannel;
  } else {
    options.executablePath = config.browserPath;
  }
  return options;
}

function contextOptions(config: BrowserLaunchConfig): BrowserContextOptions {
  const options: BrowserContextOptions = {
    deviceScaleFactor: config.deviceScaleFactor,
  };
  if (config.locale) options.locale = config.locale;
  if (config.timezoneId) options.timezoneId = config.timezoneId;
  return options;
}

function findChromiumExecutable(explicitPath = ""): string {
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

function resolveUserPath(value: string, cwd: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/")) return path.join(os.homedir(), trimmed.slice(2));
  return path.resolve(cwd, trimmed);
}

function systemLocale(): string {
  return Intl.DateTimeFormat().resolvedOptions().locale || "";
}

function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
}

function playwrightCacheCandidates(): string[] {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(os.homedir(), ".cache", "ms-playwright"),
  ].filter(Boolean);

  const candidates: string[] = [];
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

function versionSort(left: string, right: string): number {
  const a = Number(left.match(/chromium-(\d+)/)?.[1] || 0);
  const b = Number(right.match(/chromium-(\d+)/)?.[1] || 0);
  return a - b;
}

function isExecutable(candidate: string): boolean {
  try {
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function summarizeError(error: unknown): string {
  const message = errorMessage(error);
  const lines = message
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const summary: string[] = [];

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
