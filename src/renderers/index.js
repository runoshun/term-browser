import { renderBlock } from './block.js';
import { renderIterm2 } from './iterm2.js';
import { renderKitty, renderKittyCleanup } from './kitty.js';

export const renderers = new Map([
  ['block', { name: 'block', render: renderBlock }],
  ['iterm2', { name: 'iterm2', render: renderIterm2 }],
  ['kitty', { name: 'kitty', cleanup: renderKittyCleanup, render: renderKitty }]
]);

export function createRenderer(name) {
  const renderer = renderers.get(name);
  if (!renderer) {
    throw new Error(`unknown renderer: ${name}`);
  }
  return renderer;
}
