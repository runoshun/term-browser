import { renderBlock } from "./block.js";
import { renderIterm2 } from "./iterm2.js";
import { renderKitty, renderKittyCleanup } from "./kitty.js";

/**
 * @typedef {'none' | 'tmux'} RendererPassthrough
 */

/**
 * @typedef {object} RendererOptions
 * @property {number} [cleanupImageId] Existing renderer image id to delete after rendering.
 * @property {number} [cols] Terminal columns available for image output.
 * @property {number} [imageId] Renderer-specific image id for placement and cleanup.
 * @property {number} [placementId] Renderer-specific placement id.
 * @property {number} [rows] Terminal rows available for image output.
 * @property {RendererPassthrough} [passthrough] Escape wrapping mode for multiplexers.
 */

/**
 * @callback RendererRender
 * @param {Buffer} pngBuffer PNG image bytes.
 * @param {RendererOptions} [options] Renderer-specific layout options.
 * @returns {Promise<string>} Terminal escape output for the image.
 */

/**
 * @callback RendererCleanup
 * @param {RendererOptions} [options] Renderer-specific cleanup options.
 * @returns {string} Terminal escape output for cleanup.
 */

/**
 * @typedef {object} Renderer
 * @property {string} name Stable renderer name.
 * @property {RendererRender} render Render PNG bytes for the current terminal.
 * @property {RendererCleanup} [cleanup] Optional cleanup hook for stateful renderers.
 */

/** @type {Map<string, Renderer>} */
export const renderers = new Map([
  ["block", { name: "block", render: renderBlock }],
  ["iterm2", { name: "iterm2", render: renderIterm2 }],
  ["kitty", { name: "kitty", cleanup: renderKittyCleanup, render: renderKitty }],
]);

/**
 * @param {string} name Renderer name.
 * @returns {Renderer} Matching renderer object.
 */
export function createRenderer(name) {
  const renderer = renderers.get(name);
  if (!renderer) {
    throw new Error(`unknown renderer: ${name}`);
  }
  return renderer;
}
