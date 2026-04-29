import { renderBraille } from "./braille.js";
import { renderBlock } from "./block.js";
import { renderIterm2 } from "./iterm2.js";
import { renderKitty, renderKittyCleanup } from "./kitty.js";
import { renderQuadrant } from "./quadrant.js";

export type RendererPassthrough = "none" | "tmux";

export type RendererOptions = {
  cleanupImageId?: number | undefined;
  cols?: number | undefined;
  imageId?: number | undefined;
  passthrough?: RendererPassthrough | undefined;
  placementId?: number | undefined;
  rows?: number | undefined;
  viewportHeight?: number | undefined;
  viewportWidth?: number | undefined;
};

export type RendererRender = (pngBuffer: Buffer, options?: RendererOptions) => Promise<string>;

export type RendererCleanup = (options?: RendererOptions) => string;

export type Renderer = {
  cleanup?: RendererCleanup | undefined;
  name: string;
  render: RendererRender;
};

export const renderers = new Map<string, Renderer>([
  ["braille", { name: "braille", render: renderBraille }],
  ["block", { name: "block", render: renderBlock }],
  ["iterm2", { name: "iterm2", render: renderIterm2 }],
  ["kitty", { name: "kitty", cleanup: renderKittyCleanup, render: renderKitty }],
  ["quadrant", { name: "quadrant", render: renderQuadrant }],
]);

export function createRenderer(name: string): Renderer {
  const renderer = renderers.get(name);
  if (!renderer) {
    throw new Error(`unknown renderer: ${name}`);
  }
  return renderer;
}
