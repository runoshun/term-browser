import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';

/**
 * @typedef {'kitty' | 'iterm2' | 'block'} RendererName
 * @typedef {'none' | 'tmux'} KittyPassthrough
 *
 * @typedef {object} RendererState
 * @property {number | undefined} [cleanupImageId]
 * @property {number | undefined} [imageId]
 * @property {KittyPassthrough | undefined} [passthrough]
 * @property {number | undefined} [placementId]
 *
 * @typedef {object} Renderer
 * @property {RendererName} name
 *
 * @typedef {object} TerminalDisplay
 * @property {boolean} isTerminalDisplay
 */

/**
 * @param {{ env?: Record<string, string | undefined>, tmuxSignals?: string[] }} [options]
 * @returns {RendererName}
 */
export function detectRenderer({ env = process.env, tmuxSignals = undefined } = {}) {
  const signals = [
    env.KITTY_WINDOW_ID,
    env.GHOSTTY_RESOURCES_DIR,
    env.TERM_PROGRAM,
    env.TERM
  ];
  if (env.TMUX) {
    signals.push(...(tmuxSignals || detectTmuxRendererSignals()));
  }
  return detectRendererFromSignals(signals);
}

/**
 * @param {Array<string | undefined>} signals
 * @returns {RendererName}
 */
export function detectRendererFromSignals(signals) {
  const text = signals.filter(Boolean).join('\n');
  if (/kitty|ghostty/i.test(text)) return 'kitty';
  if (/iTerm/i.test(text)) return 'iterm2';
  return 'block';
}

/**
 * @param {TerminalDisplay} terminal
 * @returns {KittyPassthrough}
 */
export function detectKittyPassthrough(terminal) {
  return terminal.isTerminalDisplay && process.env.TMUX ? 'tmux' : 'none';
}

/**
 * @param {Renderer} renderer
 * @param {RendererState} rendererState
 * @param {TerminalDisplay} terminal
 * @returns {RendererState}
 */
export function prepareRendererState(renderer, rendererState, terminal) {
  if (renderer.name !== 'kitty') return rendererState;

  const passthrough = detectKittyPassthrough(terminal);
  if (passthrough === 'tmux') {
    const cleanupImageId = rendererState.imageId;
    rendererState.imageId = createKittyImageId();
    return { ...rendererState, cleanupImageId, passthrough };
  }

  if (!rendererState.imageId) {
    rendererState.imageId = createKittyImageId();
  }
  return { ...rendererState, passthrough };
}

/** @returns {string[]} */
function detectTmuxRendererSignals() {
  return [
    tmuxFormat('#{client_termname}'),
    tmuxFormat('#{client_termfeatures}'),
    tmuxEnvironment('KITTY_WINDOW_ID'),
    tmuxEnvironment('GHOSTTY_RESOURCES_DIR'),
    tmuxEnvironment('TERM_PROGRAM')
  ];
}

/**
 * @param {string} format
 * @returns {string}
 */
function tmuxFormat(format) {
  const result = spawnSync('tmux', ['display-message', '-p', format], {
    encoding: 'utf8',
    timeout: 500
  });
  return result.status === 0 ? result.stdout.trim() : '';
}

/**
 * @param {string} name
 * @returns {string}
 */
function tmuxEnvironment(name) {
  const result = spawnSync('tmux', ['show-environment', '-g', name], {
    encoding: 'utf8',
    timeout: 500
  });
  if (result.status !== 0) return '';
  const line = result.stdout.trim();
  return line.startsWith(`${name}=`) ? line.slice(name.length + 1) : '';
}

/** @returns {number} */
function createKittyImageId() {
  return randomInt(1, 0x1000000);
}
