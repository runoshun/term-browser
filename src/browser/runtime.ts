import type { Browser, BrowserContext, Page } from "playwright-core";
import { resolveAddress } from "./address.js";
import {
  createBrowserLaunchConfig,
  launchBrowser,
  type BrowserLaunchConfig,
  type BrowserLaunchOptions,
} from "./launch.js";
import { createSnapshot } from "./snapshot.js";
import { parsePointTarget } from "./target.js";

export type BrowserRuntimeOptions = BrowserLaunchOptions & {
  navigationTimeoutMs?: number | undefined;
};

type BrowserRuntimeConfig = {
  cwd: string;
  launchConfig: BrowserLaunchConfig;
  navigationTimeoutMs: number;
};

type LocalServerResponse = {
  close: () => Promise<void>;
  origin: string;
};

type SnapshotOptions = {
  boxes?: boolean | undefined;
  depth?: number | undefined;
  target?: string | undefined;
};

type TargetInput = string;
type FillOptions = { submit?: boolean | undefined };
type MouseButton = "left" | "right" | "middle";
type ScrollPosition = "top" | "bottom";

export interface BrowserRuntimePublicApi {
  back(): Promise<void>;
  checkTarget(target: TargetInput): Promise<void>;
  click(x: number, y: number): Promise<void>;
  clickTarget(target: TargetInput, button?: MouseButton): Promise<void>;
  close(): Promise<void>;
  currentUrl(): string;
  dblclickTarget(target: TargetInput, button?: MouseButton): Promise<void>;
  evaluate(expression: string): Promise<unknown>;
  evaluateTarget(expression: string, target?: TargetInput): Promise<unknown>;
  fillTarget(target: TargetInput, text: string, options?: FillOptions): Promise<void>;
  forward(): Promise<void>;
  hoverTarget(target: TargetInput): Promise<void>;
  isLoading(): Promise<boolean>;
  navigate(address: string): Promise<void>;
  press(key: string): Promise<void>;
  reload(): Promise<void>;
  resetZoom(): Promise<number>;
  resize(width: number, height: number): Promise<void>;
  resolveTarget(target: TargetInput): string;
  runCode(source: string): Promise<unknown>;
  screenshot(): Promise<Buffer>;
  scroll(deltaY: number): Promise<void>;
  scrollBy(deltaX: number, deltaY: number): Promise<void>;
  scrollTo(position: ScrollPosition): Promise<void>;
  selectTarget(target: TargetInput, value: string | string[]): Promise<void>;
  setZoom(value: number): Promise<number>;
  snapshot(options?: SnapshotOptions): Promise<string>;
  start(): Promise<void>;
  typeText(text: string): Promise<void>;
  uncheckTarget(target: TargetInput): Promise<void>;
  zoomBy(delta: number): Promise<number>;
}

export async function createBrowserRuntime(
  options: BrowserRuntimeOptions = {},
): Promise<BrowserRuntimePublicApi> {
  const cwd = process.cwd();
  return new BrowserRuntime({
    cwd,
    launchConfig: await createBrowserLaunchConfig(options, cwd),
    navigationTimeoutMs: options.navigationTimeoutMs || 10000,
  });
}

class BrowserRuntime implements BrowserRuntimePublicApi {
  private browser: Browser | undefined;
  private context: BrowserContext | undefined;
  private cwd: string;
  private launchConfig: BrowserLaunchConfig;
  private localServer: LocalServerResponse | undefined;
  private navigationTimeoutMs: number;
  private page: Page | undefined;
  private snapshotRefs: Map<string, string>;
  private viewportSize: { height: number; width: number } | undefined;
  private zoom: number;

  constructor({ cwd, launchConfig, navigationTimeoutMs }: BrowserRuntimeConfig) {
    this.cwd = cwd;
    this.launchConfig = launchConfig;
    this.navigationTimeoutMs = navigationTimeoutMs;
    this.browser = undefined;
    this.context = undefined;
    this.page = undefined;
    this.localServer = undefined;
    this.snapshotRefs = new Map();
    this.zoom = 1;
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
      await this.page.goto(resolved.url, {
        waitUntil: "commit",
        timeout: this.navigationTimeoutMs,
      });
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
  async clickTarget(target: TargetInput, button: MouseButton = "left") {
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
  async dblclickTarget(target: TargetInput, button: MouseButton = "left") {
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
    await this.page.reload({ waitUntil: "commit", timeout: this.navigationTimeoutMs });
  }

  /**
   * @returns {Promise<void>}
   */
  async back() {
    await this.page
      .goBack({ waitUntil: "commit", timeout: this.navigationTimeoutMs })
      .catch(() => null);
  }

  /**
   * @returns {Promise<void>}
   */
  async forward() {
    await this.page
      .goForward({ waitUntil: "commit", timeout: this.navigationTimeoutMs })
      .catch(() => null);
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
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
  }

  /**
   * @returns {Promise<void>}
   */
  async waitForScrollStable() {
    await this.page.evaluate(
      () =>
        new Promise<void>((resolve) => {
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
function clampZoom(value: number): number {
  return Math.min(3, Math.max(0.25, Math.round(value * 100) / 100));
}

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} timeoutMs
 * @param {string} message
 * @returns {Promise<T>}
 */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
