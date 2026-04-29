import {
  formatFooter,
  formatHeader,
  formatTextPanel,
  prepareRendererState,
  timeOnly,
} from "../terminal/index.js";
import { errorMessage, fitText } from "../utils.js";

/**
 * @typedef {object} CellOption
 * @property {'auto' | 'fixed'} mode
 * @property {number} width
 * @property {number} height
 *
 * @typedef {object} CliOptions
 * @property {CellOption} cell
 * @property {number | undefined} cols
 * @property {boolean} display
 * @property {number} reservedRows
 * @property {number | undefined} rows
 *
 * @typedef {object} TerminalLayout
 * @property {number} cellHeight
 * @property {number} cellPixelRatio
 * @property {number} cellWidth
 * @property {number} cols
 * @property {number} footerRows
 * @property {number} headerRows
 * @property {number} imageTop
 * @property {number} imageRows
 * @property {number} rows
 * @property {number} viewportHeight
 * @property {number} viewportWidth
 *
 * @typedef {object} AddressEdit
 * @property {number} cursor
 * @property {string} text
 *
 * @typedef {object} RendererState
 * @property {number | undefined} [cleanupImageId]
 * @property {number | undefined} [imageId]
 * @property {'none' | 'tmux' | undefined} [passthrough]
 * @property {number | undefined} [placementId]
 *
 * @typedef {object} Renderer
 * @property {'kitty' | 'iterm2' | 'block' | 'braille' | 'quadrant'} name
 * @property {(pngBuffer: Buffer, options?: object) => Promise<string>} render
 *
 * @typedef {object} BrowserRuntime
 * @property {(width: number, height: number) => Promise<void>} resize
 * @property {() => Promise<Buffer>} screenshot
 * @property {() => Promise<boolean>} isLoading
 * @property {() => string} currentUrl
 *
 * @typedef {object} TerminalSessionLike
 * @property {boolean} isTerminalDisplay
 * @property {(options: { cols?: number, rows?: number, reservedRows: number, cell: CellOption }) => TerminalLayout} layout
 *
 * @typedef {object} BrowserFrame
 * @property {Date} capturedAt
 * @property {string | undefined} [error]
 * @property {string} footer
 * @property {number} frameNumber
 * @property {string} header
 * @property {TerminalLayout} layout
 * @property {boolean} loading
 * @property {string} output
 * @property {string} pageUrl
 * @property {'kitty' | 'iterm2' | 'block' | 'braille' | 'quadrant'} renderer
 * @property {number} screenshotBytes
 * @property {string} status
 */

/**
 * @param {object} params
 * @param {AddressEdit | undefined} params.addressEdit
 * @param {unknown} params.error
 * @param {boolean} params.inputMode
 * @param {CliOptions} params.options
 * @param {Renderer} params.renderer
 * @param {BrowserRuntime} params.runtime
 * @param {TerminalSessionLike} params.terminal
 * @param {number} params.frameNumber
 * @param {string} params.lastMessage
 * @returns {BrowserFrame}
 */
export function captureErrorFrame({
  addressEdit,
  error,
  inputMode,
  options,
  renderer,
  runtime,
  terminal,
  frameNumber,
  lastMessage,
}) {
  const layout = terminal.layout({
    cols: options.cols,
    rows: options.rows,
    reservedRows: options.reservedRows,
    cell: options.cell,
  });
  const capturedAt = new Date();
  const pageUrl = safeCurrentUrl(runtime);
  const rawMessage = errorMessage(error);
  const message = `error: ${rawMessage}`;
  const output = options.display ? formatTextPanel(message, layout) : "";

  return {
    capturedAt,
    error: rawMessage,
    footer: formatFooter({
      addressEditing: Boolean(addressEdit),
      inputMode,
      message: lastMessage,
      width: layout.cols,
    }),
    frameNumber,
    header: formatHeader({ addressEdit, loading: false, pageUrl, width: layout.cols }),
    layout,
    loading: false,
    output,
    pageUrl,
    renderer: renderer.name,
    screenshotBytes: 0,
    status: fitText(`term-browser  ${timeOnly(capturedAt)}  ${pageUrl}`, layout.cols),
  };
}

/**
 * @param {object} params
 * @param {AddressEdit | undefined} params.addressEdit
 * @param {boolean} params.inputMode
 * @param {CliOptions} params.options
 * @param {string} params.panelText
 * @param {Renderer} params.renderer
 * @param {RendererState} params.rendererState
 * @param {BrowserRuntime} params.runtime
 * @param {TerminalSessionLike} params.terminal
 * @param {number} params.frameNumber
 * @param {string} params.lastMessage
 * @returns {Promise<BrowserFrame>}
 */
export async function captureFrame({
  addressEdit,
  inputMode,
  options,
  panelText,
  renderer,
  rendererState,
  runtime,
  terminal,
  frameNumber,
  lastMessage,
}) {
  const layout = terminal.layout({
    cols: options.cols,
    rows: options.rows,
    reservedRows: options.reservedRows,
    cell: options.cell,
  });

  await runtime.resize(layout.viewportWidth, layout.viewportHeight);
  const capturedAt = new Date();
  const pageUrl = runtime.currentUrl();
  const loading = await runtime.isLoading();
  const screenshot = panelText ? Buffer.alloc(0) : await runtime.screenshot();
  const output = panelText
    ? formatTextPanel(panelText, layout)
    : options.display
      ? await renderer.render(screenshot, {
          ...prepareRendererState(renderer, rendererState, terminal),
          cols: layout.cols,
          rows: layout.imageRows,
          viewportWidth: layout.viewportWidth,
          viewportHeight: layout.viewportHeight,
        })
      : "";

  return {
    capturedAt,
    footer: formatFooter({
      addressEditing: Boolean(addressEdit),
      inputMode,
      message: lastMessage,
      width: layout.cols,
    }),
    frameNumber,
    header: formatHeader({ addressEdit, frameNumber, loading, pageUrl, width: layout.cols }),
    layout,
    loading,
    output,
    pageUrl,
    renderer: renderer.name,
    screenshotBytes: screenshot.length,
    status: fitText(`term-browser  ${timeOnly(capturedAt)}  ${pageUrl}`, layout.cols),
  };
}

/**
 * @param {object} params
 * @param {AddressEdit | undefined} params.addressEdit
 * @param {number} params.frameNumber
 * @param {boolean} params.inputMode
 * @param {BrowserFrame} params.lastFrame
 * @param {string} params.lastMessage
 * @param {BrowserRuntime} params.runtime
 * @returns {BrowserFrame}
 */
export function staleLoadingFrame({
  addressEdit,
  frameNumber,
  inputMode,
  lastFrame,
  lastMessage,
  runtime,
}) {
  const capturedAt = new Date();
  const pageUrl = safeCurrentUrl(runtime) || lastFrame.pageUrl;
  return {
    ...lastFrame,
    capturedAt,
    footer: formatFooter({
      addressEditing: Boolean(addressEdit),
      inputMode,
      message: lastMessage,
      width: lastFrame.layout.cols,
    }),
    frameNumber,
    header: formatHeader({
      addressEdit,
      frameNumber,
      loading: true,
      pageUrl,
      width: lastFrame.layout.cols,
    }),
    loading: true,
    pageUrl,
    status: fitText(`term-browser  ${timeOnly(capturedAt)}  ${pageUrl}`, lastFrame.layout.cols),
  };
}

/**
 * @param {BrowserFrame} frame
 * @returns {string}
 */
export function formatCaptureSummary(frame) {
  const { layout } = frame;
  const fields = [
    `frame=${frame.frameNumber}`,
    `capturedAt=${frame.capturedAt.toISOString()}`,
    `url=${frame.pageUrl}`,
    `renderer=${frame.renderer}`,
    `viewport=${layout.viewportWidth}x${layout.viewportHeight}`,
    `terminal=${layout.cols}x${layout.rows}`,
    `imageRows=${layout.imageRows}`,
    `cell=${layout.cellWidth}x${layout.cellHeight}`,
    `screenshotBytes=${frame.screenshotBytes}`,
  ];
  if (frame.error) fields.push(`error=${JSON.stringify(frame.error)}`);
  return fields.join(" ") + "\n";
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isTransientCaptureError(error) {
  const message = errorMessage(error);
  return [
    "Execution context was destroyed",
    "Cannot find context with specified id",
    "Inspected target navigated or closed",
    "Navigation failed because page was closed",
    "page.evaluate: Target page, context or browser has been closed",
    "page.screenshot: Target page, context or browser has been closed",
    "Protocol error (Page.captureScreenshot)",
  ].some((part) => message.includes(part));
}

/**
 * @param {BrowserRuntime} runtime
 * @returns {string}
 */
export function safeCurrentUrl(runtime) {
  try {
    return runtime.currentUrl();
  } catch {
    return "";
  }
}
