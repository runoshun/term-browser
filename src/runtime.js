import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createLocalServer, isLocalFile } from './server.js';

export async function createBrowserRuntime(options) {
  if (options.backend === 'playwright-cli') {
    return new PlaywrightCliRuntime({ cwd: process.cwd(), options });
  }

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
    this.snapshotRefs = new Map();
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
    await this.waitForRenderReady();
    return await this.page.screenshot({ type: 'png', animations: 'disabled' });
  }

  async scroll(deltaY) {
    await this.scrollBy(0, deltaY);
  }

  async scrollBy(deltaX, deltaY) {
    await this.page.evaluate(({ x, y }) => {
      const scroller = document.scrollingElement || document.documentElement;
      scroller.scrollLeft += x;
      scroller.scrollTop += y;
    }, { x: deltaX, y: deltaY });
    await this.waitForScrollStable();
  }

  async scrollTo(position) {
    await this.page.evaluate((target) => {
      const scroller = document.scrollingElement || document.documentElement;
      if (target === 'top') {
        scroller.scrollTop = 0;
      } else if (target === 'bottom') {
        scroller.scrollTop = scroller.scrollHeight;
      }
    }, position);
    await this.waitForScrollStable();
  }

  async click(x, y) {
    await this.page.mouse.click(x, y);
    await this.waitForRenderReady();
  }

  async clickTarget(target, button = 'left') {
    const point = parsePointTarget(target);
    if (point) {
      await this.page.mouse.click(point.x, point.y, { button });
    } else {
      await this.page.locator(this.resolveTarget(target)).click({ button });
    }
    await this.waitForRenderReady();
  }

  async dblclickTarget(target, button = 'left') {
    const point = parsePointTarget(target);
    if (point) {
      await this.page.mouse.dblclick(point.x, point.y, { button });
    } else {
      await this.page.locator(this.resolveTarget(target)).dblclick({ button });
    }
    await this.waitForRenderReady();
  }

  async hoverTarget(target) {
    const point = parsePointTarget(target);
    if (point) {
      await this.page.mouse.move(point.x, point.y);
    } else {
      await this.page.locator(this.resolveTarget(target)).hover();
    }
  }

  async fillTarget(target, text, { submit = false } = {}) {
    await this.page.locator(this.resolveTarget(target)).fill(text);
    if (submit) {
      await this.page.keyboard.press('Enter');
    }
    await this.waitForRenderReady();
  }

  async typeText(text) {
    await this.page.keyboard.type(text);
    await this.waitForRenderReady();
  }

  async press(key) {
    await this.page.keyboard.press(key);
    await this.waitForRenderReady();
  }

  async checkTarget(target) {
    await this.page.locator(this.resolveTarget(target)).check();
    await this.waitForRenderReady();
  }

  async uncheckTarget(target) {
    await this.page.locator(this.resolveTarget(target)).uncheck();
    await this.waitForRenderReady();
  }

  async selectTarget(target, value) {
    await this.page.locator(this.resolveTarget(target)).selectOption(value);
    await this.waitForRenderReady();
  }

  async evaluateTarget(expression, target = '') {
    if (!target) return await this.evaluate(expression);
    return await withTimeout(
      this.page.locator(this.resolveTarget(target)).evaluate((element, source) => {
        const value = globalThis.eval(source);
        return typeof value === 'function' ? value(element) : value;
      }, expression),
      5000,
      'element evaluation timed out after 5000ms'
    );
  }

  async runCode(source) {
    const code = source.trim();
    if (!code) throw new Error('run-code needs JavaScript source');
    const fn = globalThis.eval(code);
    if (typeof fn !== 'function') {
      throw new Error('run-code source must evaluate to a function');
    }
    return await withTimeout(Promise.resolve(fn(this.page)), 10000, 'run-code timed out after 10000ms');
  }

  async snapshot({ target = '', depth = undefined, boxes = false } = {}) {
    const resolvedTarget = target ? this.resolveTarget(target) : '';
    const result = await this.page.evaluate(createSnapshot, {
      boxes,
      depth,
      target: resolvedTarget
    });
    this.snapshotRefs = new Map(result.refs.map((entry) => [entry.ref, entry.selector]));
    return result.text;
  }

  resolveTarget(target) {
    const trimmed = target.trim();
    if (!trimmed) throw new Error('target is empty');
    return this.snapshotRefs.get(trimmed) || trimmed;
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
      this.page.evaluate(async (source) => {
        const value = globalThis.eval(source);
        return typeof value === 'function' ? await value() : value;
      }, expression),
      5000,
      'js evaluation timed out after 5000ms'
    );
  }

  currentUrl() {
    return this.page?.url() || '';
  }

  async waitForRenderReady() {
    await this.page.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
  }

  async waitForScrollStable() {
    await this.page.evaluate(() => new Promise((resolve) => {
      const position = () => {
        const scroller = document.scrollingElement || document.documentElement;
        return `${scroller.scrollLeft},${scroller.scrollTop}`;
      };
      let previous = position();
      let stableFrames = 0;

      const tick = () => {
        const current = position();
        stableFrames = current === previous ? stableFrames + 1 : 0;
        previous = current;
        if (stableFrames >= 2) {
          resolve();
          return;
        }
        requestAnimationFrame(tick);
      };

      requestAnimationFrame(tick);
    }));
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

class PlaywrightCliRuntime {
  constructor({ cwd, options }) {
    this.cwd = cwd;
    this.options = options;
    this.session = options.playwrightSession;
    this.browser = options.playwrightBrowser;
    this.executable = options.playwrightCli;
    this.localServer = undefined;
    this.opened = false;
    this.pageUrl = '';
    this.viewport = undefined;
  }

  async start() {
    await this.runGlobal(['--version'], { timeoutMs: 10000 }).catch((error) => {
      throw new Error([
        `failed to run ${this.executable}`,
        'Install @playwright/cli or pass --playwright-cli with an executable path.',
        `Original error: ${summarizeError(error)}`
      ].join('\n'), { cause: error });
    });
  }

  async navigate(address) {
    const resolved = await resolveAddress(address, this.cwd);
    const previousServer = this.localServer;
    try {
      if (this.opened) {
        await this.runSession(['goto', resolved.url]);
      } else {
        await this.runSession(['open', `--browser=${this.browser}`, resolved.url], { timeoutMs: 60000 });
        this.opened = true;
      }
      this.pageUrl = resolved.url;
      this.localServer = resolved.server;
      await previousServer?.close();
    } catch (error) {
      await resolved.server?.close();
      throw error;
    }
  }

  async resize(width, height) {
    if (this.viewport?.width === width && this.viewport?.height === height) return;
    await this.runSession(['resize', String(width), String(height)]);
    this.viewport = { width, height };
  }

  async screenshot() {
    const result = await this.runRaw([
      'run-code',
      'async page => {' +
        'await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));' +
        'return { url: page.url(), png: (await page.screenshot({ type: "png", animations: "disabled" })).toString("base64") };' +
      '}'
    ], { timeoutMs: 60000 });

    if (!result || typeof result !== 'object' || typeof result.png !== 'string') {
      throw new Error('playwright-cli did not return a screenshot payload');
    }
    this.pageUrl = typeof result.url === 'string' ? result.url : this.pageUrl;
    return Buffer.from(result.png, 'base64');
  }

  async scroll(deltaY) {
    await this.scrollBy(0, deltaY);
  }

  async scrollBy(deltaX, deltaY) {
    await this.runRaw([
      'run-code',
      `async page => {
        await page.evaluate(({ x, y }) => {
          const scroller = document.scrollingElement || document.documentElement;
          scroller.scrollLeft += x;
          scroller.scrollTop += y;
        }, ${JSON.stringify({ x: deltaX, y: deltaY })});
        await page.evaluate(() => new Promise((resolve) => {
          const position = () => {
            const scroller = document.scrollingElement || document.documentElement;
            return \`\${scroller.scrollLeft},\${scroller.scrollTop}\`;
          };
          let previous = position();
          let stableFrames = 0;
          const tick = () => {
            const current = position();
            stableFrames = current === previous ? stableFrames + 1 : 0;
            previous = current;
            if (stableFrames >= 2) {
              resolve();
              return;
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }));
      }`
    ]);
  }

  async scrollTo(position) {
    await this.runRaw([
      'run-code',
      `async page => {
        await page.evaluate((target) => {
          const scroller = document.scrollingElement || document.documentElement;
          if (target === 'top') {
            scroller.scrollTop = 0;
          } else if (target === 'bottom') {
            scroller.scrollTop = scroller.scrollHeight;
          }
        }, ${JSON.stringify(position)});
        await page.evaluate(() => new Promise((resolve) => {
          const position = () => {
            const scroller = document.scrollingElement || document.documentElement;
            return \`\${scroller.scrollLeft},\${scroller.scrollTop}\`;
          };
          let previous = position();
          let stableFrames = 0;
          const tick = () => {
            const current = position();
            stableFrames = current === previous ? stableFrames + 1 : 0;
            previous = current;
            if (stableFrames >= 2) {
              resolve();
              return;
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }));
      }`
    ]);
  }

  async click(x, y) {
    const url = await this.runRaw([
      'run-code',
      `async page => {
        await page.mouse.click(${JSON.stringify(x)}, ${JSON.stringify(y)});
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        return page.url();
      }`
    ]);
    if (typeof url === 'string') {
      this.pageUrl = url;
    }
  }

  async clickTarget(target, button = 'left') {
    const point = parsePointTarget(target);
    if (point) {
      await this.click(point.x, point.y);
      return;
    }
    await this.runRaw(['click', target, button]);
  }

  async dblclickTarget(target, button = 'left') {
    await this.runRaw(['dblclick', target, button]);
  }

  async hoverTarget(target) {
    await this.runRaw(['hover', target]);
  }

  async fillTarget(target, text, { submit = false } = {}) {
    const args = ['fill', target, text];
    if (submit) args.push('--submit');
    await this.runRaw(args);
  }

  async typeText(text) {
    await this.runRaw(['type', text]);
  }

  async press(key) {
    await this.runRaw(['press', key]);
  }

  async checkTarget(target) {
    await this.runRaw(['check', target]);
  }

  async uncheckTarget(target) {
    await this.runRaw(['uncheck', target]);
  }

  async selectTarget(target, value) {
    await this.runRaw(['select', target, value]);
  }

  async evaluateTarget(expression, target = '') {
    const args = ['eval', expression];
    if (target) args.push(target);
    return await this.runRaw(args);
  }

  async runCode(source) {
    return await this.runRaw(['run-code', source], { timeoutMs: 10000 });
  }

  async snapshot({ target = '', depth = undefined, boxes = false } = {}) {
    const args = ['snapshot'];
    if (boxes) args.push('--boxes');
    if (depth !== undefined) args.push(`--depth=${depth}`);
    if (target) args.push(target);
    return String(await this.runRaw(args));
  }

  async reload() {
    await this.runSession(['reload']);
  }

  async back() {
    await this.runSession(['go-back']).catch(() => null);
  }

  async forward() {
    await this.runSession(['go-forward']).catch(() => null);
  }

  async evaluate(expression) {
    return await this.runRaw([
      'run-code',
      `async page => await page.evaluate(async source => {
        const value = globalThis.eval(source);
        return typeof value === 'function' ? await value() : value;
      }, ${JSON.stringify(expression)})`
    ]);
  }

  currentUrl() {
    return this.pageUrl;
  }

  async close() {
    const cleanup = [this.localServer?.close()];
    if (this.options.closePlaywrightSession) {
      cleanup.push(this.runSession(['close'], { timeoutMs: 10000 }).catch(() => null));
    }
    await Promise.allSettled(cleanup.filter(Boolean));
  }

  async runRaw(args, options = {}) {
    const output = await this.runSession(['--raw', ...args], options);
    return parsePlaywrightCliRaw(output.stdout);
  }

  async runSession(args, options = {}) {
    return await this.runGlobal([`-s=${this.session}`, ...args], options);
  }

  async runGlobal(args, options = {}) {
    return await runProcess(this.executable, args, {
      cwd: this.cwd,
      timeoutMs: options.timeoutMs ?? 30000
    });
  }
}

function parsePointTarget(target) {
  const match = String(target).trim().match(/^(-?\d+(?:\.\d+)?)(?:,|\s+)(-?\d+(?:\.\d+)?)$/);
  if (!match) return undefined;
  return {
    x: Number(match[1]),
    y: Number(match[2])
  };
}

function createSnapshot({ target, depth, boxes }) {
  const root = target ? document.querySelector(target) : document.body || document.documentElement;
  if (!root) {
    return {
      refs: [],
      text: `No element matches ${target}`
    };
  }

  const refs = [];
  const lines = [];
  const maxDepth = Number.isInteger(depth) && depth >= 0 ? depth : 8;
  let refIndex = 1;

  const escapeCss = (value) => {
    if (globalThis.CSS?.escape) return globalThis.CSS.escape(value);
    return String(value).replace(/["\\#.:,[\]>+~*'=()\s]/g, '\\$&');
  };

  const selectorFor = (element) => {
    if (element.id) return `#${escapeCss(element.id)}`;
    const parts = [];
    let current = element;
    while (current && current.nodeType === Node.ELEMENT_NODE && current !== document.documentElement) {
      let part = current.localName.toLowerCase();
      const parent = current.parentElement;
      if (parent) {
        const siblings = [...parent.children].filter((child) => child.localName === current.localName);
        if (siblings.length > 1) {
          part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
        }
      }
      parts.unshift(part);
      current = parent;
    }
    return parts.join(' > ');
  };

  const normalize = (value, limit = 100) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, limit);
  const isVisible = (element) => {
    if (!(element instanceof Element)) return false;
    if (element === document.body || element === document.documentElement) return true;
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const roleFor = (element) => {
    const explicit = normalize(element.getAttribute('role'), 40).split(' ')[0];
    if (explicit) return explicit;
    const tag = element.localName.toLowerCase();
    if (tag === 'a' && element.hasAttribute('href')) return 'link';
    if (tag === 'button') return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'img') return 'img';
    if (/^h[1-6]$/.test(tag)) return 'heading';
    if (tag === 'input') {
      const type = (element.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
      if (type === 'range') return 'slider';
      return 'textbox';
    }
    return '';
  };

  const labelledByText = (element) => {
    const id = element.getAttribute('aria-labelledby');
    if (!id) return '';
    return normalize(id.split(/\s+/).map((part) => document.getElementById(part)?.textContent || '').join(' '));
  };

  const nameFor = (element) => {
    const tag = element.localName.toLowerCase();
    return normalize(
      element.getAttribute('aria-label') ||
      labelledByText(element) ||
      element.getAttribute('alt') ||
      element.getAttribute('title') ||
      element.getAttribute('placeholder') ||
      (tag === 'input' ? element.value : '') ||
      element.innerText ||
      element.textContent
    );
  };

  const interesting = (element, role, name) => {
    if (!role) return false;
    if (['button', 'link', 'textbox', 'checkbox', 'radio', 'combobox', 'slider'].includes(role)) return true;
    if (['heading', 'img'].includes(role) && name) return true;
    return element.hasAttribute('aria-label') || element.hasAttribute('aria-labelledby');
  };

  const attributesFor = (element, role) => {
    const attrs = [];
    if (role === 'heading') {
      const level = element.localName.match(/^h([1-6])$/)?.[1] || element.getAttribute('aria-level');
      if (level) attrs.push(`level=${level}`);
    }
    if ('disabled' in element && element.disabled) attrs.push('disabled=true');
    if (element.getAttribute('aria-disabled') === 'true') attrs.push('disabled=true');
    if ('checked' in element) attrs.push(`checked=${element.checked ? 'true' : 'false'}`);
    if ('value' in element && element.value && !['button', 'checkbox', 'radio'].includes(role)) {
      attrs.push(`value="${normalize(element.value, 40)}"`);
    }
    if (boxes) {
      const rect = element.getBoundingClientRect();
      attrs.push(`box=${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}`);
    }
    return attrs;
  };

  const visit = (element, level) => {
    if (level > maxDepth || !isVisible(element)) return;
    const role = roleFor(element);
    const name = nameFor(element);
    if (interesting(element, role, name)) {
      const ref = `e${refIndex++}`;
      const attrs = [`ref=${ref}`, ...attributesFor(element, role)];
      const label = name ? ` "${name.replace(/"/g, '\\"')}"` : '';
      lines.push(`${'  '.repeat(level)}- ${role}${label} [${attrs.join(' ')}]`);
      refs.push({ ref, selector: selectorFor(element) });
    }
    for (const child of element.children) {
      visit(child, level + 1);
    }
  };

  visit(root, 0);
  return {
    refs,
    text: lines.length ? lines.join('\n') : 'Snapshot is empty.'
  };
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

function parsePlaywrightCliRaw(stdout) {
  const text = stdout.trim();
  if (!text) return '';
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function runProcess(command, args, { cwd, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      child.kill('SIGTERM');
      reject(new Error(`${command} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const detail = stderr.trim() || stdout.trim() || `exit ${code ?? signal}`;
        reject(new Error(`${command} ${args.join(' ')} failed: ${detail}`));
      }
    });
  });
}
