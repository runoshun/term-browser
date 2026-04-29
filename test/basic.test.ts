import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pngjs from "pngjs";
import {
  browserPointFromMouse,
  browserKeyForTerminalInput,
  detectRenderer,
  detectRendererFromSignals,
  formatHeader,
  formatTextPanel,
  headerActionFromMouse,
  isTransientCaptureError,
  isTextInputKey,
  parseCommandArgs,
} from "../src/cli/index.js";
import {
  controlCommandFromArgs,
  createControlServer,
  parseControlArgs,
  sendControlCommand,
} from "../src/control/index.js";
import {
  browserCommandHelp,
  buildPlaywrightInstallArgs,
  commandResult,
  createBrowserCommandRunner,
  createBrowserRuntime,
  parseInstallArgs,
} from "../src/browser/index.js";
import { parseArgs } from "../src/cli/options.js";
import { renderBraille } from "../src/renderers/braille.js";
import { renderIterm2 } from "../src/renderers/iterm2.js";
import { renderKitty, renderKittyCleanup } from "../src/renderers/kitty.js";
import { renderQuadrant } from "../src/renderers/quadrant.js";
import { measuredCellSize, TerminalSession } from "../src/terminal/index.js";

const { PNG } = pngjs;

test("parseArgs handles smoke options", () => {
  const options = parseArgs([
    "examples/demo.html",
    "--once",
    "--no-display",
    "--cols",
    "80",
    "--rows",
    "24",
  ]);
  assert.equal(options.target, "examples/demo.html");
  assert.equal(options.frames, 1);
  assert.equal(options.display, false);
  assert.equal(options.cols, 80);
  assert.equal(options.rows, 24);
  assert.equal(options.browserChannel, "chrome");
  assert.equal(options.browserPath, "");
  assert.equal(options.deviceScaleFactor, 1);
  assert.equal(options.profileDir, "~/.local/share/term-browser/profiles/default");
  assert.equal(options.keyScrollPixels, 240);
  assert.equal(options.navigationTimeoutMs, 10000);
  assert.equal(options.wheelScrollPixels, 100);
});

test("parseArgs handles scroll amounts and device scale factor", () => {
  const options = parseArgs([
    "examples/demo.html",
    "--wheel-scroll",
    "180",
    "--key-scroll",
    "360",
    "--device-scale-factor",
    "2",
  ]);
  assert.equal(options.deviceScaleFactor, 2);
  assert.equal(options.wheelScrollPixels, 180);
  assert.equal(options.keyScrollPixels, 360);
});

test("parseArgs handles browser compatibility options", () => {
  const options = parseArgs([
    "https://example.com",
    "--profile-dir",
    ".term-browser/profile",
    "--browser-channel",
    "chrome",
    "--playwright-package",
    "./fake-playwright.js",
    "--browser-launch-options",
    '{"args":["--disable-gpu"],"timeout":3000}',
    "--headful",
    "--locale",
    "ja-JP",
    "--timezone",
    "Asia/Tokyo",
    "--navigation-timeout",
    "3000",
  ]);
  assert.equal(options.profileDir, ".term-browser/profile");
  assert.equal(options.browserChannel, "chrome");
  assert.equal(options.playwrightPackage, "./fake-playwright.js");
  assert.deepEqual(options.browserLaunchOptions, { args: ["--disable-gpu"], timeout: 3000 });
  assert.equal(options.headless, false);
  assert.equal(options.locale, "ja-JP");
  assert.equal(options.timezone, "Asia/Tokyo");
  assert.equal(options.navigationTimeoutMs, 3000);
});

test("parseArgs rejects invalid browser launch options", () => {
  assert.throws(
    () => parseArgs(["https://example.com", "--browser-launch-options", "[]"]),
    /must be a JSON object/,
  );
  assert.throws(
    () => parseArgs(["https://example.com", "--browser-launch-options", '{"args":"--wat"}']),
    /args must be an array of strings/,
  );
});

test("createBrowserRuntime loads a custom Chromium package and appends launch args", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "term-browser-runtime-"));
  const modulePath = path.join(tempDir, "fake-playwright.mjs");
  writeFileSync(
    modulePath,
    `
export const chromium = {
  async launch(options) {
    globalThis.__termBrowserFakeLaunchOptions = options;
    return {
      async newContext(contextOptions) {
        globalThis.__termBrowserFakeContextOptions = contextOptions;
        return {
          pages() { return []; },
          async newPage() {
            return {
              async setViewportSize(size) {
                globalThis.__termBrowserFakeViewportSizes.push(size);
              }
            };
          }
        };
      }
    };
  },
  async launchPersistentContext() {
    throw new Error('launchPersistentContext should not be called');
  }
};
`,
  );

  try {
    delete globalThis.__termBrowserFakeLaunchOptions;
    delete globalThis.__termBrowserFakeContextOptions;
    globalThis.__termBrowserFakeViewportSizes = [];
    const runtime = await createBrowserRuntime({
      browserChannel: "chrome",
      browserLaunchOptions: { args: ["--disable-gpu"], timeout: 3000 },
      deviceScaleFactor: 2,
      locale: "",
      playwrightPackage: modulePath,
      profileDir: "",
      timezone: "",
    });

    await runtime.start();
    await runtime.resize(800, 600);
    await runtime.resize(800, 600);
    await runtime.resize(1024, 768);

    assert.deepEqual(globalThis.__termBrowserFakeLaunchOptions, {
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
      channel: "chrome",
      headless: true,
      timeout: 3000,
    });
    assert.equal(globalThis.__termBrowserFakeContextOptions.deviceScaleFactor, 2);
    assert.deepEqual(globalThis.__termBrowserFakeViewportSizes, [
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
    ]);
  } finally {
    delete globalThis.__termBrowserFakeLaunchOptions;
    delete globalThis.__termBrowserFakeContextOptions;
    delete globalThis.__termBrowserFakeViewportSizes;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("parseArgs rejects conflicting browser path and channel", () => {
  assert.throws(
    () =>
      parseArgs([
        "https://example.com",
        "--browser-path",
        "/tmp/chrome",
        "--browser-channel",
        "chrome",
      ]),
    /cannot be used together/,
  );
});

test("parseArgs lets browser path override the default chrome channel", () => {
  const options = parseArgs(["https://example.com", "--browser-path", "/tmp/chrome"]);
  assert.equal(options.browserPath, "/tmp/chrome");
  assert.equal(options.browserChannel, "");
});

test("parseInstallArgs defaults to chrome install", () => {
  assert.deepEqual(buildPlaywrightInstallArgs(parseInstallArgs([])), ["install", "chrome"]);
});

test("parseInstallArgs passes Playwright install options", () => {
  assert.deepEqual(
    buildPlaywrightInstallArgs(
      parseInstallArgs(["chromium", "--dry-run", "--with-deps", "--force"]),
    ),
    ["install", "--with-deps", "--dry-run", "--force", "chromium"],
  );
});

test("parseInstallArgs list mode does not add default chrome", () => {
  assert.deepEqual(buildPlaywrightInstallArgs(parseInstallArgs(["--list"])), ["install", "--list"]);
});

test("parseInstallArgs rejects unknown install flags", () => {
  assert.throws(() => parseInstallArgs(["--wat"]), /unknown install option/);
});

test("parseArgs handles control session options", () => {
  const options = parseArgs([
    "https://example.com",
    "--session",
    "tb",
    "--control-socket",
    "/tmp/tb.sock",
  ]);
  assert.equal(options.sessionName, "tb");
  assert.equal(options.controlSocket, "/tmp/tb.sock");
});

test("parseCommandArgs handles quoted command arguments", () => {
  assert.deepEqual(parseCommandArgs('e1 "hello world" --submit'), [
    "e1",
    "hello world",
    "--submit",
  ]);
  assert.deepEqual(parseCommandArgs("e2 'single quoted'"), ["e2", "single quoted"]);
  assert.deepEqual(parseCommandArgs("100 200 right"), ["100", "200", "right"]);
});

test("parseCommandArgs keeps zoom command examples simple", () => {
  assert.deepEqual(parseCommandArgs("125%"), ["125%"]);
  assert.deepEqual(parseCommandArgs("1.25"), ["1.25"]);
});

test("parseControlArgs keeps command flags and negative values intact", () => {
  const options = parseControlArgs(["-s=tb", "mousewheel", "0", "-600"]);
  assert.equal(options.sessionName, "tb");
  assert.deepEqual(options.commandArgs, ["mousewheel", "0", "-600"]);
});

test("controlCommandFromArgs preserves arguments with spaces", () => {
  assert.equal(
    controlCommandFromArgs(["eval", "el => el.textContent", "e5"]),
    'eval "el => el.textContent" e5',
  );
});

test("control server can receive an external command", async (context) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "term-browser-control-"));
  const socketPath = path.join(directory, "tb.sock");
  let server;
  try {
    server = await createControlServer({
      onCommand: async (command) => ({ message: "ok", output: `got ${command}` }),
      sessionName: "tb",
      socketPath,
    });
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    if (error?.code === "EPERM") {
      context.skip("Unix domain sockets are not permitted in this sandbox");
      return;
    }
    throw error;
  }

  try {
    const response = await sendControlCommand({
      command: "snapshot --boxes",
      sessionName: "tb",
      socketPath,
    });
    assert.equal(response.output, "got snapshot --boxes");
  } finally {
    await server.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("browser command runner dispatches external control commands", async () => {
  const calls = [];
  const runner = createBrowserCommandRunner({
    help: () => commandResult("help", browserCommandHelp()),
    quit: () => {
      calls.push(["quit"]);
      return commandResult("quit");
    },
    requestQuietRender: (message = "") => commandResult(message),
    requestRender: (message = "", panelText = "") => commandResult(message, panelText),
    runtime: fakeCommandRuntime(calls),
    terminalWidth: () => 80,
  });

  assert.equal((await runner.runCommand("scroll -120")).message, "scrolled -120");
  assert.deepEqual(calls.shift(), ["scroll", -120]);

  assert.equal((await runner.runCommand("zoom 125%")).message, "zoom 125%");
  assert.deepEqual(calls.shift(), ["setZoom", 1.25]);

  assert.equal((await runner.runCommand("help")).panelText, browserCommandHelp());

  assert.equal((await runner.runCommand("quit")).message, "quit");
  assert.deepEqual(calls.shift(), ["quit"]);
});

test("formatTextPanel overwrites the full terminal line width", () => {
  assert.equal(
    formatTextPanel("short\nthis line is long", { cols: 8, imageRows: 3 }),
    "short   \nthis ...\n",
  );
});

test("detectRenderer detects kitty-capable terminals from direct and tmux signals", () => {
  assert.equal(detectRendererFromSignals(["xterm-kitty"]), "kitty");
  assert.equal(detectRendererFromSignals(["xterm-ghostty"]), "kitty");
  assert.equal(
    detectRenderer({
      env: { TERM: "tmux-256color", TMUX: "/tmp/tmux.sock" },
      tmuxSignals: ["xterm-kitty"],
    }),
    "kitty",
  );
  assert.equal(
    detectRenderer({
      env: { TERM: "tmux-256color", TMUX: "/tmp/tmux.sock" },
      tmuxSignals: ["xterm-ghostty"],
    }),
    "kitty",
  );
});

test("detectRenderer falls back to iTerm2 and block", () => {
  assert.equal(detectRendererFromSignals(["iTerm.app", "xterm-256color"]), "iterm2");
  assert.equal(detectRendererFromSignals(["tmux-256color"]), "block");
});

test("parseArgs rejects sixel later but accepts it as a renderer option", () => {
  const options = parseArgs(["https://example.com", "--renderer", "sixel"]);
  assert.equal(options.renderer, "sixel");
});

test("parseArgs accepts text fallback renderers", () => {
  assert.equal(parseArgs(["https://example.com", "--renderer", "braille"]).renderer, "braille");
  assert.equal(parseArgs(["https://example.com", "--renderer", "quadrant"]).renderer, "quadrant");
});

test("renderer escape output is generated from a buffer", async () => {
  const buffer = Buffer.from("not-a-real-png");
  assert.match(
    await renderKitty(buffer, { cols: 80, imageId: 42, rows: 20 }),
    /^\x1b_Ga=T,f=100,t=d,z=-1,i=42,p=1,q=2,c=80,r=20,C=1,m=0;/,
  );
  assert.match(
    await renderIterm2(buffer, { cols: 80, rows: 20 }),
    /^\x1b]1337;File=inline=1;width=80;height=20;/,
  );
});

test("text fallback renderers generate higher-density glyph output", async () => {
  const png = tinyRgbaPng([
    [255, 255, 255, 255],
    [0, 0, 0, 255],
    [0, 0, 0, 255],
    [255, 255, 255, 255],
  ]);

  assert.match(
    await renderBraille(png, { cols: 1, rows: 1 }),
    /\x1b\[38;2;255;255;255m⢣\x1b\[0m\n/,
  );
  assert.match(
    await renderQuadrant(png, { cols: 1, rows: 1 }),
    /\x1b\[38;2;255;255;255m\x1b\[48;2;0;0;0m▚\x1b\[0m\n/,
  );
});

test("kitty renderer can wrap graphics commands for tmux passthrough", async () => {
  const output = await renderKitty(Buffer.from("abc"), {
    cols: 2,
    imageId: 42,
    rows: 1,
    passthrough: "tmux",
  });
  assert.equal(
    output,
    `\x1bPtmux;\x1b\x1b_Ga=T,f=100,t=d,i=42,p=1,q=2,U=1,c=2,r=1,m=0;YWJj\x1b\x1b\\\x1b\\\x1b[38;2;0;0;42m${String.fromCodePoint(0x10eeee)}${String.fromCodePoint(0x0305)}${String.fromCodePoint(0x10eeee)}\x1b[39m\n`,
  );
});

test("kitty renderer uses one row diacritic per placeholder row", async () => {
  const output = await renderKitty(Buffer.from("abc"), {
    cols: 3,
    imageId: 0x123456,
    rows: 2,
    passthrough: "tmux",
  });
  assert.match(
    output,
    new RegExp(
      `\\x1b\\[38;2;18;52;86m${String.fromCodePoint(0x10eeee)}${String.fromCodePoint(0x0305)}${String.fromCodePoint(0x10eeee)}${String.fromCodePoint(0x10eeee)}\\x1b\\[39m\\n`,
    ),
  );
  assert.match(
    output,
    new RegExp(
      `\\x1b\\[38;2;18;52;86m${String.fromCodePoint(0x10eeee)}${String.fromCodePoint(0x030d)}${String.fromCodePoint(0x10eeee)}${String.fromCodePoint(0x10eeee)}\\x1b\\[39m\\n`,
    ),
  );
});

test("kitty tmux placeholder cleanup runs after new placeholders", async () => {
  const output = await renderKitty(Buffer.from("abc"), {
    cleanupImageId: 41,
    cols: 2,
    imageId: 42,
    rows: 1,
    passthrough: "tmux",
  });
  const placeholderIndex = output.indexOf(String.fromCodePoint(0x10eeee));
  const cleanupIndex = output.indexOf("\x1bPtmux;\x1b\x1b_Ga=d,d=I,i=41,q=2");
  assert.ok(placeholderIndex > 0);
  assert.ok(cleanupIndex > placeholderIndex);
});

test("kitty renderer can delete images by id", () => {
  assert.equal(renderKittyCleanup({ imageId: 42 }), "\x1b_Ga=d,d=I,i=42,q=2\x1b\\");
});

test("terminal render writes header before image and footer at bottom", () => {
  const writes = [];
  const output = {
    columns: 80,
    rows: 24,
    isTTY: true,
    write(value) {
      writes.push(value);
    },
  };
  const terminal = new TerminalSession({
    altScreen: false,
    clearEachFrame: false,
    console: false,
    display: true,
    frames: 0,
    input: {},
    output,
  });
  terminal.render("IMAGE\n", "HEADER", "FOOTER", { footerRows: 1, headerRows: 1 });
  assert.equal(writes[0], "\x1b[H");
  assert.equal(writes[1], "\x1b[1;1H\x1b[2KHEADER");
  assert.equal(writes[2], "\x1b[2;1H");
  assert.equal(writes[3], "IMAGE");
  assert.equal(writes.join("").includes("IMAGE\n\x1b[J"), false);
  assert.equal(writes.join("").includes("\x1b[24;1H\x1b[2KFOOTER"), true);

  const beforeHeaderOnly = writes.length;
  terminal.renderHeader("NEXT", { headerRows: 1 });
  assert.equal(writes.length, beforeHeaderOnly + 1);
  assert.equal(writes.at(-1), "\x1b[1;1H\x1b[2KNEXT");

  terminal.renderHeader("IGNORED", { headerRows: 0 });
  assert.equal(writes.length, beforeHeaderOnly + 1);
});

test("terminal auto cell size can use measured terminal pixels", () => {
  const normalDpi = measuredCellSize({ cols: 80, rows: 24, width: 640, height: 408 });
  assert.equal(normalDpi.width, 8);
  assert.equal(normalDpi.height, 17);
  assert.equal(normalDpi.pixelRatio, 1);

  const highDpi = measuredCellSize({ cols: 80, rows: 24, width: 1280, height: 816 });
  assert.equal(highDpi.width, 8);
  assert.equal(highDpi.height, 17);
  assert.equal(highDpi.pixelRatio, 2);

  const terminal = createInputTerminal();
  terminal.measuredCell = { width: 8, height: 17 };
  const layout = terminal.layout({
    cell: { mode: "auto", width: 10, height: 20 },
    cols: 80,
    reservedRows: 2,
    rows: 24,
  });
  assert.equal(layout.viewportWidth, 640);
  assert.equal(layout.viewportHeight, 374);
  assert.equal(layout.headerRows, 1);
  assert.equal(layout.footerRows, 1);
  assert.equal(layout.imageTop, 1);
});

test("mouse hit testing separates header controls from page coordinates", () => {
  const frame = {
    layout: {
      cols: 80,
      headerRows: 1,
      imageRows: 22,
      imageTop: 1,
      viewportHeight: 440,
      viewportWidth: 800,
    },
  };

  assert.equal(headerActionFromMouse({ x: 2, y: 1 }, frame), "back");
  assert.equal(headerActionFromMouse({ x: 6, y: 1 }, frame), "forward");
  assert.equal(headerActionFromMouse({ x: 10, y: 1 }, frame), "address");
  assert.equal(headerActionFromMouse({ x: 10, y: 2 }, frame), "");
  assert.deepEqual(browserPointFromMouse({ x: 1, y: 2 }, frame), { x: 5, y: 10 });
  assert.equal(browserPointFromMouse({ x: 1, y: 1 }, frame), undefined);
});

test("header address editing renders draft with cursor at the end", () => {
  const text = "https://example.com";
  const header = formatHeader({
    addressEdit: { cursor: text.length, text },
    pageUrl: "https://old.example",
    width: 32,
  });
  const visible = stripAnsi(header);

  assert.equal(visible.length, 32);
  assert.equal(visible.includes(text), true);
  assert.match(header, /\x1b\[48;5;250m\x1b\[38;5;16m \x1b\[0m/);
});

test("header can reserve the right edge for a loading spinner", () => {
  const header = formatHeader({
    frameNumber: 2,
    loading: true,
    pageUrl: "https://example.com/some/long/path",
    width: 24,
  });
  const visible = stripAnsi(header);

  assert.equal(visible.length, 24);
  assert.equal(visible.endsWith("| "), true);
});

test("terminal parses SGR mouse press input", async () => {
  const terminal = createInputTerminal();
  terminal.handleData(Buffer.from("\x1b[<0;10;5M"));

  assert.deepEqual(await terminal.readKey(0), {
    action: "press",
    button: "left",
    rawButton: 0,
    type: "mouse",
    x: 10,
    y: 5,
  });
});

test("terminal parses fragmented SGR mouse wheel input", async () => {
  const terminal = createInputTerminal();
  terminal.handleData(Buffer.from("\x1b[<6"));
  assert.equal(terminal.keyQueue.length, 0);

  terminal.handleData(Buffer.from("5;4;3M"));
  assert.deepEqual(await terminal.readKey(0), {
    action: "wheel",
    button: "wheelDown",
    rawButton: 65,
    type: "mouse",
    x: 4,
    y: 3,
  });
});

test("terminal parses special key escape sequences", async () => {
  const terminal = createInputTerminal();
  terminal.handleData(Buffer.from("\x1b[3~\x1b[5~\x1b[6~"));

  assert.equal(await terminal.readKey(0), "Delete");
  assert.equal(await terminal.readKey(0), "PageUp");
  assert.equal(await terminal.readKey(0), "PageDown");
});

test("terminal parses fragmented special key escape sequences", async () => {
  const terminal = createInputTerminal();
  terminal.handleData(Buffer.from("\x1b[3"));
  assert.equal(terminal.keyQueue.length, 0);

  terminal.handleData(Buffer.from("~"));
  assert.equal(await terminal.readKey(0), "Delete");
});

test("terminal emits standalone escape for pass-through handling", async () => {
  const terminal = createInputTerminal();
  terminal.handleData(Buffer.from("\x1b"));

  assert.equal(await terminal.readKey(0), "\x1b");
});

test("browser key mapping handles pass-through and text input keys", () => {
  assert.equal(browserKeyForTerminalInput("\r"), "Enter");
  assert.equal(browserKeyForTerminalInput(" "), "Space");
  assert.equal(browserKeyForTerminalInput("\x1b"), "Escape");
  assert.equal(browserKeyForTerminalInput("\x7f"), "Backspace");
  assert.equal(browserKeyForTerminalInput("Delete"), "Delete");
  assert.equal(browserKeyForTerminalInput("ArrowLeft"), "ArrowLeft");
  assert.equal(browserKeyForTerminalInput("x"), "");
  assert.equal(isTextInputKey("x"), true);
  assert.equal(isTextInputKey(" "), true);
  assert.equal(isTextInputKey("\x7f"), false);
  assert.equal(isTextInputKey("Delete"), false);
});

test("transient capture errors are recognized", () => {
  assert.equal(
    isTransientCaptureError(
      new Error(
        "page.evaluate: Execution context was destroyed, most likely because of a navigation",
      ),
    ),
    true,
  );
  assert.equal(
    isTransientCaptureError(
      new Error("page.screenshot: Target page, context or browser has been closed"),
    ),
    true,
  );
  assert.equal(isTransientCaptureError(new Error("renderer failed")), false);
});

function createInputTerminal() {
  return new TerminalSession({
    altScreen: false,
    clearEachFrame: false,
    console: false,
    display: false,
    frames: 0,
    input: {},
    output: {
      columns: 80,
      rows: 24,
      isTTY: false,
      write() {},
    },
  });
}

function fakeCommandRuntime(calls) {
  return {
    async navigate(address) {
      calls.push(["navigate", address]);
    },
    async scroll(deltaY) {
      calls.push(["scroll", deltaY]);
    },
    async scrollBy(deltaX, deltaY) {
      calls.push(["scrollBy", deltaX, deltaY]);
    },
    async scrollTo(position) {
      calls.push(["scrollTo", position]);
    },
    async reload() {
      calls.push(["reload"]);
    },
    async back() {
      calls.push(["back"]);
    },
    async forward() {
      calls.push(["forward"]);
    },
    async setZoom(value) {
      calls.push(["setZoom", value]);
      return value;
    },
    async zoomBy(delta) {
      calls.push(["zoomBy", delta]);
      return 1 + delta;
    },
    async resetZoom() {
      calls.push(["resetZoom"]);
      return 1;
    },
    async snapshot() {
      calls.push(["snapshot"]);
      return "snapshot text";
    },
    async clickTarget(target, button) {
      calls.push(["clickTarget", target, button]);
    },
    async dblclickTarget(target, button) {
      calls.push(["dblclickTarget", target, button]);
    },
    async hoverTarget(target) {
      calls.push(["hoverTarget", target]);
    },
    async fillTarget(target, text, options) {
      calls.push(["fillTarget", target, text, options]);
    },
    async typeText(text) {
      calls.push(["typeText", text]);
    },
    async press(key) {
      calls.push(["press", key]);
    },
    async checkTarget(target) {
      calls.push(["checkTarget", target]);
    },
    async uncheckTarget(target) {
      calls.push(["uncheckTarget", target]);
    },
    async selectTarget(target, value) {
      calls.push(["selectTarget", target, value]);
    },
    async evaluateTarget(expression, target) {
      calls.push(["evaluateTarget", expression, target]);
      return "result";
    },
    async runCode(source) {
      calls.push(["runCode", source]);
      return "result";
    },
    async evaluate(expression) {
      calls.push(["evaluate", expression]);
      return "result";
    },
  };
}

function stripAnsi(value) {
  return value.replace(/\x1b\[[0-9;]*m/g, "");
}

function tinyRgbaPng(pixels: Array<[number, number, number, number]>): Buffer {
  const png = new PNG({ height: 2, width: 2 });
  for (let index = 0; index < pixels.length; index += 1) {
    const [r, g, b, a] = pixels[index];
    png.data[index * 4] = r;
    png.data[index * 4 + 1] = g;
    png.data[index * 4 + 2] = b;
    png.data[index * 4 + 3] = a;
  }
  return PNG.sync.write(png);
}
