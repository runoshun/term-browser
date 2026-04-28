import { resolveAddress } from "./address.js";
import { createBrowserLaunchConfig, launchBrowser } from "./launch.js";
import { createSnapshot } from "./snapshot.js";
import { parsePointTarget } from "./target.js";

/**
 * @typedef {import('./launch.js').BrowserLaunchOptions} BrowserRuntimeOptions
 * @typedef {import('./launch.js').BrowserLaunchConfig} BrowserLaunchConfig
 *
 * @typedef {object} BrowserRuntimeConfig
 * @property {string} cwd Directory used to resolve local file addresses.
 * @property {BrowserLaunchConfig} launchConfig Browser startup configuration.
 *
 * @typedef {object} LocalServerResponse
 * @property {string} origin Local HTTP origin used to serve a file directory.
 * @property {() => Promise<void>} close Stops the local HTTP server.
 *
 * @typedef {object} SnapshotOptions
 * @property {string} [target=''] Snapshot root as a snapshot ref or selector.
 * @property {number|undefined} [depth] Maximum DOM depth to visit.
 * @property {boolean} [boxes=false] Include element bounding boxes in the snapshot text.
 *
 * @typedef {string} TargetInput Snapshot ref, selector, or coordinate target.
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
  return new BrowserRuntime({
    cwd,
    launchConfig: await createBrowserLaunchConfig(options, cwd),
  });
}

class BrowserRuntime {
  /**
   * @param {BrowserRuntimeConfig} config
   */
  constructor({ cwd, launchConfig }) {
    /** @type {string} */
    this.cwd = cwd;
    /** @type {BrowserLaunchConfig} */
    this.launchConfig = launchConfig;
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
    /** @type {{ width: number, height: number } | undefined} */
    this.viewportSize = undefined;
  }

  /**
   * @returns {Promise<void>}
   */
  async start() {
    const session = await launchBrowser(this.launchConfig);
    this.browser = session.browser;
    this.context = session.context;
    this.page = session.page;
  }

  /**
   * @param {string} address
   * @returns {Promise<void>}
   */
  async navigate(address) {
    const resolved = await resolveAddress(address, this.cwd);
    const previousServer = this.localServer;
    try {
      await this.page.goto(resolved.url, { waitUntil: "domcontentloaded", timeout: 30000 });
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
    if (this.viewportSize?.width === width && this.viewportSize.height === height) return;
    await this.page.setViewportSize({ width, height });
    this.viewportSize = { width, height };
  }

  /**
   * @returns {Promise<Buffer>}
   */
  async screenshot() {
    await this.waitForRenderReady();
    return await this.page.screenshot({ type: "png", animations: "disabled" });
  }

  /**
   * @returns {Promise<boolean>}
   */
  async isLoading() {
    try {
      return await this.page.evaluate(() => document.readyState !== "complete");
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
      root.style.zoom = zoom === 1 ? "" : String(zoom);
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
    await this.page.evaluate(
      ({ x, y }) => {
        const scroller = document.scrollingElement || document.documentElement;
        scroller.scrollLeft += x;
        scroller.scrollTop += y;
      },
      { x: deltaX, y: deltaY },
    );
    await this.waitForScrollStable();
  }

  /**
   * @param {ScrollPosition} position
   * @returns {Promise<void>}
   */
  async scrollTo(position) {
    await this.page.evaluate((target) => {
      const scroller = document.scrollingElement || document.documentElement;
      if (target === "top") {
        scroller.scrollTop = 0;
      } else if (target === "bottom") {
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
  async clickTarget(target, button = "left") {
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
  async dblclickTarget(target, button = "left") {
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
      await this.page.keyboard.press("Enter");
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
  async evaluateTarget(expression, target = "") {
    if (!target) return await this.evaluate(expression);
    return await withTimeout(
      this.page.locator(this.resolveTarget(target)).evaluate((element, source) => {
        const value = globalThis.eval(source);
        return typeof value === "function" ? value(element) : value;
      }, expression),
      5000,
      "element evaluation timed out after 5000ms",
    );
  }

  /**
   * @param {string} source
   * @returns {Promise<unknown>}
   */
  async runCode(source) {
    const code = source.trim();
    if (!code) throw new Error("run-code needs JavaScript source");
    const fn = globalThis.eval(code);
    if (typeof fn !== "function") {
      throw new Error("run-code source must evaluate to a function");
    }
    return await withTimeout(
      Promise.resolve(fn(this.page)),
      10000,
      "run-code timed out after 10000ms",
    );
  }

  /**
   * @param {SnapshotOptions} [options]
   * @returns {Promise<string>}
   */
  async snapshot({ target = "", depth = undefined, boxes = false } = {}) {
    const resolvedTarget = target ? this.resolveTarget(target) : "";
    const result = await this.page.evaluate(createSnapshot, {
      boxes,
      depth,
      target: resolvedTarget,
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
    if (!trimmed) throw new Error("target is empty");
    return this.snapshotRefs.get(trimmed) || trimmed;
  }

  /**
   * @returns {Promise<void>}
   */
  async reload() {
    await this.page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
  }

  /**
   * @returns {Promise<void>}
   */
  async back() {
    await this.page.goBack({ waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => null);
  }

  /**
   * @returns {Promise<void>}
   */
  async forward() {
    await this.page.goForward({ waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => null);
  }

  /**
   * @param {string} expression
   * @returns {Promise<unknown>}
   */
  async evaluate(expression) {
    return await withTimeout(
      this.page.evaluate(async (source) => {
        const value = globalThis.eval(source);
        return typeof value === "function" ? await value() : value;
      }, expression),
      5000,
      "js evaluation timed out after 5000ms",
    );
  }

  /**
   * @returns {string}
   */
  currentUrl() {
    return this.page?.url() || "";
  }

  /**
   * @returns {Promise<void>}
   */
  async waitForRenderReady() {
    await this.page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        }),
    );
  }

  /**
   * @returns {Promise<void>}
   */
  async waitForScrollStable() {
    await this.page.evaluate(
      () =>
        new Promise((resolve) => {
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
        }),
    );
  }

  /**
   * @returns {Promise<void>}
   */
  async close() {
    const cleanup = [this.localServer?.close(), this.context?.close(), this.browser?.close()];
    await Promise.allSettled(cleanup.filter(Boolean));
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
