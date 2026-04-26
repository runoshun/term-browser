import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createLocalServer, isLocalFile } from './server.js';

/**
 * @typedef {object} BrowserRuntimeOptions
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
 * @typedef {object} BrowserRuntimeConfig
 * @property {string} browserChannel Playwright browser channel, such as "chrome".
 * @property {Record<string, unknown>} browserLaunchOptions Extra Chromium launch options.
 * @property {string} browserPath Chromium/Chrome executable path.
 * @property {import('playwright-core').BrowserType} chromium Playwright-compatible Chromium browser type.
 * @property {string} cwd Directory used to resolve local file addresses.
 * @property {number} [deviceScaleFactor=1] Device scale factor for the Playwright context.
 * @property {boolean} headless Whether Chromium should run headless.
 * @property {string} locale Browser locale.
 * @property {string} profileDir Persistent browser profile directory.
 * @property {string} timezoneId Browser time zone id.
 *
 * @typedef {object} LocalServerResponse
 * @property {string} origin Local HTTP origin used to serve a file directory.
 * @property {() => Promise<void>} close Stops the local HTTP server.
 *
 * @typedef {object} ResolvedAddress
 * @property {string} url URL that Playwright can navigate to.
 * @property {LocalServerResponse|undefined} server Local server opened for a file address, if any.
 *
 * @typedef {object} SnapshotOptions
 * @property {string} [target=''] Snapshot root as a snapshot ref or selector.
 * @property {number|undefined} [depth] Maximum DOM depth to visit.
 * @property {boolean} [boxes=false] Include element bounding boxes in the snapshot text.
 *
 * @typedef {object} SnapshotEvaluationOptions
 * @property {string} target Resolved snapshot root selector.
 * @property {number|undefined} depth Maximum DOM depth to visit.
 * @property {boolean} boxes Include element bounding boxes in the snapshot text.
 *
 * @typedef {object} SnapshotRef
 * @property {string} ref Snapshot reference emitted in text, such as "e1".
 * @property {string} selector Selector used to resolve the reference later.
 *
 * @typedef {object} SnapshotResult
 * @property {SnapshotRef[]} refs Element references collected during snapshot creation.
 * @property {string} text Rendered snapshot text.
 *
 * @typedef {string} TargetInput Snapshot ref, selector, or coordinate target.
 * @typedef {string} PointTargetInput Coordinate target in "x,y" or "x y" form.
 *
 * @typedef {object} PointTarget
 * @property {number} x Viewport x coordinate in CSS pixels.
 * @property {number} y Viewport y coordinate in CSS pixels.
 *
 * @typedef {object} FillOptions
 * @property {boolean} [submit=false] Press Enter after filling the target.
 *
 * @typedef {'left'|'right'|'middle'} MouseButton
 * @typedef {'top'|'bottom'} ScrollPosition
 *
 * @typedef {object} BrowserRuntimePublicApi
 * @property {() => Promise<void>} start
 * @property {(address: string) => Promise<void>} navigate
 * @property {(width: number, height: number) => Promise<void>} resize
 * @property {() => Promise<Buffer>} screenshot
 * @property {() => Promise<boolean>} isLoading
 * @property {(delta: number) => Promise<number>} zoomBy
 * @property {() => Promise<number>} resetZoom
 * @property {(value: number) => Promise<number>} setZoom
 * @property {(deltaY: number) => Promise<void>} scroll
 * @property {(deltaX: number, deltaY: number) => Promise<void>} scrollBy
 * @property {(position: ScrollPosition) => Promise<void>} scrollTo
 * @property {(x: number, y: number) => Promise<void>} click
 * @property {(target: TargetInput, button?: MouseButton) => Promise<void>} clickTarget
 * @property {(target: TargetInput, button?: MouseButton) => Promise<void>} dblclickTarget
 * @property {(target: TargetInput) => Promise<void>} hoverTarget
 * @property {(target: TargetInput, text: string, options?: FillOptions) => Promise<void>} fillTarget
 * @property {(text: string) => Promise<void>} typeText
 * @property {(key: string) => Promise<void>} press
 * @property {(target: TargetInput) => Promise<void>} checkTarget
 * @property {(target: TargetInput) => Promise<void>} uncheckTarget
 * @property {(target: TargetInput, value: string|string[]) => Promise<void>} selectTarget
 * @property {(expression: string, target?: TargetInput) => Promise<unknown>} evaluateTarget
 * @property {(source: string) => Promise<unknown>} runCode
 * @property {(options?: SnapshotOptions) => Promise<string>} snapshot
 * @property {(target: TargetInput) => string} resolveTarget
 * @property {() => Promise<void>} reload
 * @property {() => Promise<void>} back
 * @property {() => Promise<void>} forward
 * @property {(expression: string) => Promise<unknown>} evaluate
 * @property {() => string} currentUrl
 * @property {() => Promise<void>} close
 */

/**
 * @param {BrowserRuntimeOptions} [options]
 * @returns {Promise<BrowserRuntimePublicApi>}
 */
export async function createBrowserRuntime(options = {}) {
  const cwd = process.cwd();
  const browserChannel = options.browserChannel || '';
  const explicitBrowserPath = resolveUserPath(options.browserPath || '', cwd);
  if (explicitBrowserPath && !isExecutable(explicitBrowserPath)) {
    throw new Error(`browser executable is not executable: ${explicitBrowserPath}`);
  }

  const browserPath = browserChannel ? '' : findChromiumExecutable(explicitBrowserPath);
  if (!browserChannel && !browserPath) {
    throw new Error('no Chromium/Chrome executable found. Install Playwright browsers or set CHROME_PATH.');
  }

  const chromium = await loadChromium(options.playwrightPackage || 'playwright-core', cwd);
  return new BrowserRuntime({
    browserChannel,
    browserLaunchOptions: normalizeBrowserLaunchOptions(options.browserLaunchOptions || {}),
    browserPath,
    chromium,
    cwd,
    deviceScaleFactor: options.deviceScaleFactor || 1,
    headless: options.headless !== false,
    locale: options.locale || systemLocale(),
    profileDir: resolveUserPath(options.profileDir || '', cwd),
    timezoneId: options.timezone || systemTimeZone()
  });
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
    throw new Error(`failed to load Playwright package "${specifier}": ${summarizeError(error)}`, { cause: error });
  }

  const namespace = /** @type {{ chromium?: unknown, default?: { chromium?: unknown } }} */ (module);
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
  const requireFromCwd = createRequire(path.join(cwd, 'package.json'));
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
  return Boolean(value)
    && typeof value === 'object'
    && typeof /** @type {{ launch?: unknown }} */ (value).launch === 'function'
    && typeof /** @type {{ launchPersistentContext?: unknown }} */ (value).launchPersistentContext === 'function';
}

/**
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
function normalizeBrowserLaunchOptions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('browserLaunchOptions must be an object');
  }

  if ('args' in value) {
    const args = /** @type {{ args?: unknown }} */ (value).args;
    if (!Array.isArray(args) || !args.every((item) => typeof item === 'string')) {
      throw new Error('browserLaunchOptions.args must be an array of strings');
    }
  }

  return /** @type {Record<string, unknown>} */ (value);
}

class BrowserRuntime {
  /**
   * @param {BrowserRuntimeConfig} config
   */
  constructor({
    browserChannel,
    browserLaunchOptions,
    browserPath,
    chromium,
    cwd,
    deviceScaleFactor = 1,
    headless,
    locale,
    profileDir,
    timezoneId
  }) {
    /** @type {string} */
    this.browserChannel = browserChannel;
    /** @type {Record<string, unknown>} */
    this.browserLaunchOptions = browserLaunchOptions;
    /** @type {string} */
    this.browserPath = browserPath;
    /** @type {import('playwright-core').BrowserType} */
    this.chromium = chromium;
    /** @type {string} */
    this.cwd = cwd;
    /** @type {number} */
    this.deviceScaleFactor = deviceScaleFactor;
    /** @type {boolean} */
    this.headless = headless;
    /** @type {string} */
    this.locale = locale;
    /** @type {string} */
    this.profileDir = profileDir;
    /** @type {string} */
    this.timezoneId = timezoneId;
    /** @type {import('playwright-core').Browser|undefined} */
    this.browser = undefined;
    /** @type {import('playwright-core').BrowserContext|undefined} */
    this.context = undefined;
    /** @type {import('playwright-core').Page|undefined} */
    this.page = undefined;
    /** @type {LocalServerResponse|undefined} */
    this.localServer = undefined;
    /** @type {Map<string, string>} */
    this.snapshotRefs = new Map();
    /** @type {number} */
    this.zoom = 1;
  }

  /**
   * @returns {Promise<void>}
   */
  async start() {
    try {
      if (this.profileDir) {
        this.context = await this.chromium.launchPersistentContext(this.profileDir, {
          ...this.launchOptions(),
          ...this.contextOptions()
        });
        this.browser = this.context.browser() || undefined;
      } else {
        this.browser = await this.chromium.launch(this.launchOptions());
        this.context = await this.browser.newContext(this.contextOptions());
      }
    } catch (error) {
      const launchHint = this.browserChannel
        ? `Run \`term-browser install ${this.browserChannel}\`, or use --browser-path, TERM_BROWSER_BROWSER_PATH, CHROME_PATH, or PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to point at an executable.`
        : 'Check --browser-path, TERM_BROWSER_BROWSER_PATH, CHROME_PATH, PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, run `term-browser install chromium`, or retry outside a restricted sandbox.';
      throw new Error([
        `failed to launch Chromium${this.browserChannel ? ` channel ${this.browserChannel}` : ` at ${this.browserPath}`}`,
        launchHint,
        `Original error: ${summarizeError(error)}`
      ].join('\n'), { cause: error });
    }
    this.page = this.context.pages()[0] || await this.context.newPage();
  }

  /**
   * @returns {import('playwright-core').LaunchOptions}
   */
  launchOptions() {
    /** @type {import('playwright-core').LaunchOptions} */
    const baseOptions = {
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
      headless: this.headless
    };
    const extraOptions = { ...this.browserLaunchOptions };
    const extraArgs = Array.isArray(extraOptions.args) ? extraOptions.args : [];
    delete extraOptions.args;

    /** @type {import('playwright-core').LaunchOptions} */
    const options = {
      ...baseOptions,
      ...extraOptions,
      args: [...baseOptions.args, ...extraArgs]
    };
    if (this.browserChannel) {
      options.channel = this.browserChannel;
    } else {
      options.executablePath = this.browserPath;
    }
    return options;
  }

  /**
   * @returns {import('playwright-core').BrowserContextOptions}
   */
  contextOptions() {
    /** @type {import('playwright-core').BrowserContextOptions} */
    const options = {
      deviceScaleFactor: this.deviceScaleFactor
    };
    if (this.locale) options.locale = this.locale;
    if (this.timezoneId) options.timezoneId = this.timezoneId;
    return options;
  }

  /**
   * @param {string} address
   * @returns {Promise<void>}
   */
  async navigate(address) {
    const resolved = await resolveAddress(address, this.cwd);
    const previousServer = this.localServer;
    try {
      await this.page.goto(resolved.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await this.applyZoom();
      this.localServer = resolved.server;
      await previousServer?.close();
    } catch (error) {
      await resolved.server?.close();
      throw error;
    }
  }

  /**
   * @param {number} width
   * @param {number} height
   * @returns {Promise<void>}
   */
  async resize(width, height) {
    await this.page.setViewportSize({ width, height });
  }

  /**
   * @returns {Promise<Buffer>}
   */
  async screenshot() {
    await this.waitForRenderReady();
    return await this.page.screenshot({ type: 'png', animations: 'disabled' });
  }

  /**
   * @returns {Promise<boolean>}
   */
  async isLoading() {
    try {
      return await this.page.evaluate(() => document.readyState !== 'complete');
    } catch {
      return true;
    }
  }

  /**
   * @param {number} delta
   * @returns {Promise<number>}
   */
  async zoomBy(delta) {
    return await this.setZoom(this.zoom + delta);
  }

  /**
   * @returns {Promise<number>}
   */
  async resetZoom() {
    return await this.setZoom(1);
  }

  /**
   * @param {number} value
   * @returns {Promise<number>}
   */
  async setZoom(value) {
    this.zoom = clampZoom(value);
    await this.applyZoom();
    await this.waitForRenderReady();
    return this.zoom;
  }

  /**
   * @returns {Promise<void>}
   */
  async applyZoom() {
    await this.page.evaluate((zoom) => {
      const root = document.documentElement;
      root.style.zoom = zoom === 1 ? '' : String(zoom);
    }, this.zoom);
  }

  /**
   * @param {number} deltaY
   * @returns {Promise<void>}
   */
  async scroll(deltaY) {
    await this.scrollBy(0, deltaY);
  }

  /**
   * @param {number} deltaX
   * @param {number} deltaY
   * @returns {Promise<void>}
   */
  async scrollBy(deltaX, deltaY) {
    await this.page.evaluate(({ x, y }) => {
      const scroller = document.scrollingElement || document.documentElement;
      scroller.scrollLeft += x;
      scroller.scrollTop += y;
    }, { x: deltaX, y: deltaY });
    await this.waitForScrollStable();
  }

  /**
   * @param {ScrollPosition} position
   * @returns {Promise<void>}
   */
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

  /**
   * @param {number} x
   * @param {number} y
   * @returns {Promise<void>}
   */
  async click(x, y) {
    await this.page.mouse.click(x, y);
    await this.waitForRenderReady();
  }

  /**
   * @param {TargetInput} target
   * @param {MouseButton} [button]
   * @returns {Promise<void>}
   */
  async clickTarget(target, button = 'left') {
    const point = parsePointTarget(target);
    if (point) {
      await this.page.mouse.click(point.x, point.y, { button });
    } else {
      await this.page.locator(this.resolveTarget(target)).click({ button });
    }
    await this.waitForRenderReady();
  }

  /**
   * @param {TargetInput} target
   * @param {MouseButton} [button]
   * @returns {Promise<void>}
   */
  async dblclickTarget(target, button = 'left') {
    const point = parsePointTarget(target);
    if (point) {
      await this.page.mouse.dblclick(point.x, point.y, { button });
    } else {
      await this.page.locator(this.resolveTarget(target)).dblclick({ button });
    }
    await this.waitForRenderReady();
  }

  /**
   * @param {TargetInput} target
   * @returns {Promise<void>}
   */
  async hoverTarget(target) {
    const point = parsePointTarget(target);
    if (point) {
      await this.page.mouse.move(point.x, point.y);
    } else {
      await this.page.locator(this.resolveTarget(target)).hover();
    }
  }

  /**
   * @param {TargetInput} target
   * @param {string} text
   * @param {FillOptions} [options]
   * @returns {Promise<void>}
   */
  async fillTarget(target, text, { submit = false } = {}) {
    await this.page.locator(this.resolveTarget(target)).fill(text);
    if (submit) {
      await this.page.keyboard.press('Enter');
    }
    await this.waitForRenderReady();
  }

  /**
   * @param {string} text
   * @returns {Promise<void>}
   */
  async typeText(text) {
    await this.page.keyboard.type(text);
    await this.waitForRenderReady();
  }

  /**
   * @param {string} key
   * @returns {Promise<void>}
   */
  async press(key) {
    await this.page.keyboard.press(key);
    await this.waitForRenderReady();
  }

  /**
   * @param {TargetInput} target
   * @returns {Promise<void>}
   */
  async checkTarget(target) {
    await this.page.locator(this.resolveTarget(target)).check();
    await this.waitForRenderReady();
  }

  /**
   * @param {TargetInput} target
   * @returns {Promise<void>}
   */
  async uncheckTarget(target) {
    await this.page.locator(this.resolveTarget(target)).uncheck();
    await this.waitForRenderReady();
  }

  /**
   * @param {TargetInput} target
   * @param {string|string[]} value
   * @returns {Promise<void>}
   */
  async selectTarget(target, value) {
    await this.page.locator(this.resolveTarget(target)).selectOption(value);
    await this.waitForRenderReady();
  }

  /**
   * @param {string} expression
   * @param {TargetInput} [target]
   * @returns {Promise<unknown>}
   */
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

  /**
   * @param {string} source
   * @returns {Promise<unknown>}
   */
  async runCode(source) {
    const code = source.trim();
    if (!code) throw new Error('run-code needs JavaScript source');
    const fn = globalThis.eval(code);
    if (typeof fn !== 'function') {
      throw new Error('run-code source must evaluate to a function');
    }
    return await withTimeout(Promise.resolve(fn(this.page)), 10000, 'run-code timed out after 10000ms');
  }

  /**
   * @param {SnapshotOptions} [options]
   * @returns {Promise<string>}
   */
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

  /**
   * @param {TargetInput} target
   * @returns {string}
   */
  resolveTarget(target) {
    const trimmed = target.trim();
    if (!trimmed) throw new Error('target is empty');
    return this.snapshotRefs.get(trimmed) || trimmed;
  }

  /**
   * @returns {Promise<void>}
   */
  async reload() {
    await this.page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
  }

  /**
   * @returns {Promise<void>}
   */
  async back() {
    await this.page.goBack({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
  }

  /**
   * @returns {Promise<void>}
   */
  async forward() {
    await this.page.goForward({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
  }

  /**
   * @param {string} expression
   * @returns {Promise<unknown>}
   */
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

  /**
   * @returns {string}
   */
  currentUrl() {
    return this.page?.url() || '';
  }

  /**
   * @returns {Promise<void>}
   */
  async waitForRenderReady() {
    await this.page.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
  }

  /**
   * @returns {Promise<void>}
   */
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

  /**
   * @returns {Promise<void>}
   */
  async close() {
    const cleanup = [
      this.localServer?.close(),
      this.context?.close(),
      this.browser?.close()
    ];
    await Promise.allSettled(cleanup.filter(Boolean));
  }
}

/**
 * @param {PointTargetInput} target
 * @returns {PointTarget|undefined}
 */
function parsePointTarget(target) {
  const match = String(target).trim().match(/^(-?\d+(?:\.\d+)?)(?:,|\s+)(-?\d+(?:\.\d+)?)$/);
  if (!match) return undefined;
  return {
    x: Number(match[1]),
    y: Number(match[2])
  };
}

/**
 * @param {SnapshotEvaluationOptions} options
 * @returns {SnapshotResult}
 */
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

/**
 * @param {string} input
 * @param {string} cwd
 * @returns {Promise<ResolvedAddress>}
 */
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

/**
 * @param {string} [explicitPath]
 * @returns {string}
 */
function findChromiumExecutable(explicitPath = '') {
  const explicit = [
    explicitPath,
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

/**
 * @param {string} value
 * @param {string} cwd
 * @returns {string}
 */
function resolveUserPath(value, cwd) {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/')) return path.join(os.homedir(), trimmed.slice(2));
  return path.resolve(cwd, trimmed);
}

/**
 * @returns {string}
 */
function systemLocale() {
  return Intl.DateTimeFormat().resolvedOptions().locale || '';
}

/**
 * @returns {string}
 */
function systemTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
}

/**
 * @returns {string[]}
 */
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
 * @param {number} value
 * @returns {number}
 */
function clampZoom(value) {
  return Math.min(3, Math.max(0.25, Math.round(value * 100) / 100));
}

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} timeoutMs
 * @param {string} message
 * @returns {Promise<T>}
 */
function withTimeout(promise, timeoutMs, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * @param {unknown} error
 * @returns {string}
 */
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
