import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createLocalServer, isLocalFile } from './server.js';

export async function createBrowserRuntime(options) {
  const browserPath = findChromiumExecutable();
  if (!browserPath) {
    throw new Error('no Chromium/Chrome executable found. Install Playwright browsers or set CHROME_PATH.');
  }

  return new BrowserRuntime({ browserPath, cwd: process.cwd(), options });
}

class BrowserRuntime {
  constructor({ browserPath, cwd, options }) {
    this.browserPath = browserPath;
    this.cwd = cwd;
    this.options = options;
    this.browser = undefined;
    this.context = undefined;
    this.page = undefined;
    this.localServer = undefined;
  }

  async start() {
    try {
      this.browser = await chromium.launch({
        executablePath: this.browserPath,
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage']
      });
    } catch (error) {
      throw new Error([
        `failed to launch Chromium at ${this.browserPath}`,
        'Check CHROME_PATH or PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, run `npx playwright install chromium`, or retry outside a restricted sandbox.',
        `Original error: ${summarizeError(error)}`
      ].join('\n'), { cause: error });
    }
    this.context = await this.browser.newContext();
    this.page = await this.context.newPage();
  }

  async navigate(address) {
    const resolved = await resolveAddress(address, this.cwd);
    const previousServer = this.localServer;
    try {
      await this.page.goto(resolved.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      this.localServer = resolved.server;
      await previousServer?.close();
    } catch (error) {
      await resolved.server?.close();
      throw error;
    }
  }

  async resize(width, height) {
    await this.page.setViewportSize({ width, height });
  }

  async screenshot() {
    return await this.page.screenshot({ type: 'png', animations: 'disabled' });
  }

  async scroll(deltaY) {
    await this.page.mouse.wheel(0, deltaY);
  }

  async reload() {
    await this.page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
  }

  async back() {
    await this.page.goBack({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
  }

  async forward() {
    await this.page.goForward({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
  }

  async evaluate(expression) {
    return await withTimeout(
      this.page.evaluate((source) => globalThis.eval(source), expression),
      5000,
      'js evaluation timed out after 5000ms'
    );
  }

  currentUrl() {
    return this.page?.url() || '';
  }

  async close() {
    const cleanup = [
      this.localServer?.close(),
      this.context?.close(),
      this.browser?.close()
    ];
    await Promise.allSettled(cleanup.filter(Boolean));
  }
}

async function resolveAddress(input, cwd) {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('address is empty');
  }

  if (await isLocalFile(trimmed, cwd)) {
    const absolutePath = path.resolve(cwd, trimmed);
    const server = await createLocalServer(path.dirname(absolutePath));
    return {
      server,
      url: `${server.origin}/${encodeURIComponent(path.basename(absolutePath))}`
    };
  }

  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(trimmed)) {
    return { server: undefined, url: trimmed };
  }

  if (trimmed.includes(' ')) {
    return {
      server: undefined,
      url: `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`
    };
  }

  return { server: undefined, url: `https://${trimmed}` };
}

function findChromiumExecutable() {
  const explicit = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    process.env.CHROME_PATH
  ].filter(Boolean);
  for (const candidate of explicit) {
    if (isExecutable(candidate)) return candidate;
  }

  for (const candidate of playwrightCacheCandidates()) {
    if (isExecutable(candidate)) return candidate;
  }

  for (const command of ['chromium-browser', 'chromium', 'google-chrome', 'chrome']) {
    const found = spawnSync('command', ['-v', command], {
      encoding: 'utf8',
      shell: true
    });
    const executable = found.stdout.trim();
    if (found.status === 0 && executable && isExecutable(executable)) {
      return executable;
    }
  }

  return '';
}

function playwrightCacheCandidates() {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(os.homedir(), '.cache', 'ms-playwright')
  ].filter(Boolean);

  const candidates = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('chromium-')) continue;
      const executable = path.join(root, entry.name, 'chrome-linux64', 'chrome');
      candidates.push(executable);
    }
  }

  return candidates.sort(versionSort).reverse();
}

function versionSort(left, right) {
  const a = Number(left.match(/chromium-(\d+)/)?.[1] || 0);
  const b = Number(right.match(/chromium-(\d+)/)?.[1] || 0);
  return a - b;
}

function isExecutable(candidate) {
  try {
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function withTimeout(promise, timeoutMs, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function summarizeError(error) {
  const message = error instanceof Error ? error.message : String(error);
  const lines = message
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const summary = [];

  for (const line of lines) {
    if (line.startsWith('<launching>') || line.startsWith('Call log:') || line.startsWith('- ')) {
      continue;
    }
    if (line.startsWith('<launched>') || line.includes('[err]') || line.includes('ERROR:') || summary.length === 0) {
      summary.push(line.replace(/\x1b\[[0-9;]*m/g, ''));
    }
    if (summary.length >= 4) break;
  }

  return summary.join('\n') || message.slice(0, 500);
}
