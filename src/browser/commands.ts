import {
  formatZoom,
  parseCommandArgs,
  parseFillCommand,
  parseMouseWheelCommand,
  parseSnapshotCommand,
  parseTargetButtonCommand,
  parseZoomCommand,
  requiredSingleArg,
  splitCommand,
} from "./command-parser.js";
import { formatValue } from "../utils.js";

/**
 * @typedef {object} BrowserRuntime
 * @property {(address: string) => Promise<void>} navigate
 * @property {(deltaY: number) => Promise<void>} scroll
 * @property {(deltaX: number, deltaY: number) => Promise<void>} scrollBy
 * @property {(position: 'top' | 'bottom') => Promise<void>} scrollTo
 * @property {() => Promise<void>} reload
 * @property {() => Promise<void>} back
 * @property {() => Promise<void>} forward
 * @property {(value: number) => Promise<number>} setZoom
 * @property {(delta: number) => Promise<number>} zoomBy
 * @property {() => Promise<number>} resetZoom
 * @property {(options?: object) => Promise<string>} snapshot
 * @property {(target: string, button?: string) => Promise<void>} clickTarget
 * @property {(target: string, button?: string) => Promise<void>} dblclickTarget
 * @property {(target: string) => Promise<void>} hoverTarget
 * @property {(target: string, text: string, options?: { submit?: boolean }) => Promise<void>} fillTarget
 * @property {(text: string) => Promise<void>} typeText
 * @property {(key: string) => Promise<void>} press
 * @property {(target: string) => Promise<void>} checkTarget
 * @property {(target: string) => Promise<void>} uncheckTarget
 * @property {(target: string, value: string) => Promise<void>} selectTarget
 * @property {(expression: string, target?: string) => Promise<unknown>} evaluateTarget
 * @property {(source: string) => Promise<unknown>} runCode
 * @property {(expression: string) => Promise<unknown>} evaluate
 *
 * @typedef {object} CommandResult
 * @property {string} message
 * @property {string} output
 * @property {string} panelText
 *
 * @typedef {object} BrowserCommandActions
 * @property {(address: string) => Promise<CommandResult>} open
 * @property {(value?: string) => Promise<CommandResult>} scroll
 * @property {(deltaX: number, deltaY: number, options?: { message?: string }) => Promise<CommandResult>} scrollBy
 * @property {(position: 'top' | 'bottom') => Promise<CommandResult>} scrollTo
 * @property {(args: string) => Promise<CommandResult>} mousewheel
 * @property {() => Promise<CommandResult>} reload
 * @property {() => Promise<CommandResult>} back
 * @property {() => Promise<CommandResult>} forward
 * @property {(value: string) => Promise<CommandResult>} zoom
 * @property {(delta: number) => Promise<CommandResult>} zoomBy
 * @property {() => Promise<CommandResult>} resetZoom
 * @property {(args: string) => Promise<CommandResult>} snapshot
 * @property {(args: string) => Promise<CommandResult>} click
 * @property {(args: string) => Promise<CommandResult>} dblclick
 * @property {(args: string) => Promise<CommandResult>} hover
 * @property {(args: string) => Promise<CommandResult>} fill
 * @property {(args: string) => Promise<CommandResult>} type
 * @property {(args: string) => Promise<CommandResult>} press
 * @property {(args: string) => Promise<CommandResult>} check
 * @property {(args: string) => Promise<CommandResult>} uncheck
 * @property {(args: string) => Promise<CommandResult>} select
 * @property {(args: string) => Promise<CommandResult>} eval
 * @property {(source: string) => Promise<CommandResult>} runCode
 * @property {(expression: string) => Promise<CommandResult>} js
 * @property {() => CommandResult} quit
 *
 * @typedef {object} BrowserCommandRunner
 * @property {BrowserCommandActions} actions
 * @property {(source: string) => Promise<CommandResult>} runCommand
 *
 * @typedef {object} BrowserCommandRunnerOptions
 * @property {() => CommandResult} help Returns browser command help text.
 * @property {() => CommandResult} quit Marks the browser session as done.
 * @property {(message?: string, panelText?: string, options?: { keepMessage?: boolean }) => CommandResult} requestRender
 * @property {(message?: string) => CommandResult} requestQuietRender
 * @property {BrowserRuntime} runtime
 * @property {() => number} terminalWidth
 */

/**
 * @param {BrowserCommandRunnerOptions} options
 * @returns {BrowserCommandRunner}
 */
export function createBrowserCommandRunner({
  help,
  quit,
  requestQuietRender,
  requestRender,
  runtime,
  terminalWidth,
}) {
  /** @type {BrowserCommandActions} */
  const actions = {
    async open(address) {
      if (!address.trim()) {
        return requestRender("usage: open <url-or-html-file>");
      }
      await runtime.navigate(address);
      return requestQuietRender("opened");
    },
    async scroll(value = "600") {
      if (!/^-?\d+$/.test(value.trim())) {
        return requestRender("usage: scroll <pixels>");
      }
      await runtime.scroll(Number.parseInt(value, 10));
      const message = `scrolled ${value.trim()}`;
      return requestQuietRender(message);
    },
    async scrollBy(deltaX, deltaY, { message = "scrolled" } = {}) {
      await runtime.scrollBy(deltaX, deltaY);
      return requestQuietRender(message);
    },
    async scrollTo(position) {
      await runtime.scrollTo(position);
      const message = position === "top" ? "top" : "bottom";
      return requestQuietRender(message);
    },
    async mousewheel(args) {
      const { deltaX, deltaY } = parseMouseWheelCommand(args);
      await runtime.scrollBy(deltaX, deltaY);
      return requestQuietRender(`scrolled ${deltaX},${deltaY}`);
    },
    async reload() {
      await runtime.reload();
      return requestQuietRender("reloaded");
    },
    async back() {
      await runtime.back();
      return requestQuietRender("back");
    },
    async forward() {
      await runtime.forward();
      return requestQuietRender("forward");
    },
    async zoom(value) {
      const zoom = parseZoomCommand(value);
      const nextZoom = await runtime.setZoom(zoom);
      return requestQuietRender(`zoom ${formatZoom(nextZoom)}`);
    },
    async zoomBy(delta) {
      const nextZoom = await runtime.zoomBy(delta);
      return requestQuietRender(`zoom ${formatZoom(nextZoom)}`);
    },
    async resetZoom() {
      const nextZoom = await runtime.resetZoom();
      return requestQuietRender(`zoom ${formatZoom(nextZoom)}`);
    },
    async snapshot(args) {
      const snapshotOptions = parseSnapshotCommand(args);
      const text = await runtime.snapshot(snapshotOptions);
      return requestRender("snapshot", text);
    },
    async click(args) {
      const { button, target } = parseTargetButtonCommand(args, "click");
      await runtime.clickTarget(target, button);
      return requestQuietRender(`clicked ${target}`);
    },
    async dblclick(args) {
      const { button, target } = parseTargetButtonCommand(args, "dblclick");
      await runtime.dblclickTarget(target, button);
      return requestQuietRender(`dblclicked ${target}`);
    },
    async hover(args) {
      const target = requiredSingleArg(args, "hover <target>");
      await runtime.hoverTarget(target);
      return requestQuietRender(`hovered ${target}`);
    },
    async fill(args) {
      const { submit, target, text } = parseFillCommand(args);
      await runtime.fillTarget(target, text, { submit });
      return requestQuietRender(`filled ${target}`);
    },
    async type(args) {
      const text = parseCommandArgs(args).join(" ");
      if (!text) {
        return requestRender("usage: type <text>");
      }
      await runtime.typeText(text);
      return requestQuietRender("typed");
    },
    async press(args) {
      const key = requiredSingleArg(args, "press <key>");
      await runtime.press(key);
      return requestQuietRender(`pressed ${key}`);
    },
    async check(args) {
      const target = requiredSingleArg(args, "check <target>");
      await runtime.checkTarget(target);
      return requestQuietRender(`checked ${target}`);
    },
    async uncheck(args) {
      const target = requiredSingleArg(args, "uncheck <target>");
      await runtime.uncheckTarget(target);
      return requestQuietRender(`unchecked ${target}`);
    },
    async select(args) {
      const tokens = parseCommandArgs(args);
      if (tokens.length < 2) {
        return requestRender("usage: select <target> <value>");
      }
      await runtime.selectTarget(tokens[0], tokens.slice(1).join(" "));
      return requestQuietRender(`selected ${tokens[0]}`);
    },
    async eval(args) {
      const tokens = parseCommandArgs(args);
      if (tokens.length === 0) {
        return requestRender("usage: eval <expression-or-function> [target]");
      }
      const result = await runtime.evaluateTarget(tokens[0], tokens[1] || "");
      return showCommandResult("eval", result, { requestRender, terminalWidth });
    },
    async runCode(source) {
      if (!source.trim()) {
        return requestRender("usage: run-code <page-function>");
      }
      const result = await runtime.runCode(source);
      return showCommandResult("run-code", result, { requestRender, terminalWidth });
    },
    async js(expression) {
      if (!expression.trim()) {
        return requestRender("usage: js <expression>");
      }
      const result = await runtime.evaluate(expression);
      return showCommandResult("js", result, { requestRender, terminalWidth });
    },
    quit,
  };

  return {
    actions,
    async runCommand(source) {
      const command = source.trim();
      if (!command) return commandResult("");

      const [name, rest = ""] = splitCommand(command);
      switch (name) {
        case "q":
        case "quit":
        case "exit":
          return actions.quit();
        case "o":
        case "open":
        case "goto":
          return await actions.open(rest);
        case "scroll":
          return await actions.scroll(rest || "600");
        case "mousewheel":
          return await actions.mousewheel(rest);
        case "snapshot":
          return await actions.snapshot(rest);
        case "click":
          return await actions.click(rest);
        case "dblclick":
          return await actions.dblclick(rest);
        case "hover":
          return await actions.hover(rest);
        case "fill":
          return await actions.fill(rest);
        case "type":
          return await actions.type(rest);
        case "press":
          return await actions.press(rest);
        case "check":
          return await actions.check(rest);
        case "uncheck":
          return await actions.uncheck(rest);
        case "select":
          return await actions.select(rest);
        case "eval":
          return await actions.eval(rest);
        case "run-code":
        case "run":
          return await actions.runCode(rest);
        case "r":
        case "redraw":
        case "refresh":
          return requestRender("redraw");
        case "reload":
          return await actions.reload();
        case "back":
          return await actions.back();
        case "forward":
          return await actions.forward();
        case "zoom":
          return await actions.zoom(rest || "1");
        case "reset-zoom":
          return await actions.resetZoom();
        case "js":
          return await actions.js(rest);
        case "help":
        case "?":
          return help();
        default:
          return await actions.open(command);
      }
    },
  };
}

/**
 * @param {string} [message]
 * @param {string} [panelText]
 * @returns {CommandResult}
 */
export function commandResult(message = "", panelText = "") {
  return {
    message,
    output: panelText || message,
    panelText,
  };
}

/** @returns {string} */
export function browserCommandHelp() {
  return [
    "Commands:",
    "  open/goto <url-or-file>",
    "  snapshot [target] [--depth N] [--boxes]",
    "  click <target|x,y|x y> [button]",
    "  dblclick <target|x,y|x y> [button]",
    "  hover <target|x,y|x y>",
    "  fill <target> <text> [--submit]",
    "  type <text>",
    "  press <key>",
    "  check/uncheck <target>",
    "  select <target> <value>",
    "  eval <expression-or-function> [target]",
    "  run-code <async page => ...>",
    "  scroll <pixels> / mousewheel <dx> <dy>",
    "  reload / back / forward / zoom / reset-zoom / quit",
  ].join("\n");
}

/**
 * @param {string} label
 * @param {unknown} result
 * @param {{ requestRender: BrowserCommandRunnerOptions['requestRender'], terminalWidth: () => number }} options
 * @returns {CommandResult}
 */
function showCommandResult(label, result, { requestRender, terminalWidth }) {
  const text = `${label}: ${formatValue(result)}`;
  if (text.includes("\n") || text.length > terminalWidth()) {
    return requestRender(label, text);
  }
  return requestRender(text);
}
