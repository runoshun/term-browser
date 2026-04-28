import { isPositiveInteger } from "../utils.js";

type Iterm2RenderOptions = {
  cols?: number | undefined;
  rows?: number | undefined;
};

export async function renderIterm2(
  pngBuffer: Buffer,
  { cols, rows }: Iterm2RenderOptions = {},
): Promise<string> {
  const base64 = pngBuffer.toString("base64");
  const dimensions = [
    isPositiveInteger(cols) ? `width=${cols}` : "",
    isPositiveInteger(rows) ? `height=${rows}` : "",
  ].filter(Boolean);
  return `\x1b]1337;File=inline=1;${dimensions.join(";")}${dimensions.length ? ";" : ""}preserveAspectRatio=1;size=${pngBuffer.length}:${base64}\x07\n`;
}
