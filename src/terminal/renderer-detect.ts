import { spawnSync } from "node:child_process";
import { randomInt } from "node:crypto";

export type RendererName = "kitty" | "iterm2" | "block" | "braille" | "quadrant";

export type KittyPassthrough = "none" | "tmux";

export type RendererState = {
  cleanupImageId?: number | undefined;
  imageId?: number | undefined;
  passthrough?: KittyPassthrough | undefined;
  placementId?: number | undefined;
};

export type Renderer = {
  name: RendererName;
};

export type TerminalDisplay = {
  isTerminalDisplay: boolean;
};

export type DetectRendererOptions = {
  env?: Record<string, string | undefined>;
  tmuxSignals?: string[] | undefined;
};

export function detectRenderer({
  env = process.env,
  tmuxSignals = undefined,
}: DetectRendererOptions = {}): RendererName {
  const signals = [env.KITTY_WINDOW_ID, env.GHOSTTY_RESOURCES_DIR, env.TERM_PROGRAM, env.TERM];
  if (env.TMUX) {
    signals.push(...(tmuxSignals || detectTmuxRendererSignals()));
  }
  return detectRendererFromSignals(signals);
}

export function detectRendererFromSignals(signals: Array<string | undefined>): RendererName {
  const text = signals.filter(Boolean).join("\n");
  if (/kitty|ghostty/i.test(text)) return "kitty";
  if (/iTerm/i.test(text)) return "iterm2";
  return "block";
}

export function detectKittyPassthrough(terminal: TerminalDisplay): KittyPassthrough {
  return terminal.isTerminalDisplay && process.env.TMUX ? "tmux" : "none";
}

export function prepareRendererState(
  renderer: Renderer,
  rendererState: RendererState,
  terminal: TerminalDisplay,
): RendererState {
  if (renderer.name !== "kitty") return rendererState;

  const passthrough = detectKittyPassthrough(terminal);
  if (passthrough === "tmux") {
    const cleanupImageId = rendererState.imageId;
    rendererState.imageId = createKittyImageId();
    return { ...rendererState, cleanupImageId, passthrough };
  }

  if (!rendererState.imageId) {
    rendererState.imageId = createKittyImageId();
  }
  return { ...rendererState, passthrough };
}

function detectTmuxRendererSignals(): string[] {
  return [
    tmuxFormat("#{client_termname}"),
    tmuxFormat("#{client_termfeatures}"),
    tmuxEnvironment("KITTY_WINDOW_ID"),
    tmuxEnvironment("GHOSTTY_RESOURCES_DIR"),
    tmuxEnvironment("TERM_PROGRAM"),
  ];
}

function tmuxFormat(format: string): string {
  const result = spawnSync("tmux", ["display-message", "-p", format], {
    encoding: "utf8",
    timeout: 500,
  });
  return result.status === 0 ? result.stdout.trim() : "";
}

function tmuxEnvironment(name: string): string {
  const result = spawnSync("tmux", ["show-environment", "-g", name], {
    encoding: "utf8",
    timeout: 500,
  });
  if (result.status !== 0) return "";
  const line = result.stdout.trim();
  return line.startsWith(`${name}=`) ? line.slice(name.length + 1) : "";
}

function createKittyImageId(): number {
  return randomInt(1, 0x1000000);
}
