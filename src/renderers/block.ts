import { decodePng, foregroundBackground, sampleRgb } from "./raster.js";

type BlockRenderOptions = {
  cols?: number | undefined;
  rows?: number | undefined;
};

export async function renderBlock(
  pngBuffer: Buffer,
  { cols = 80, rows = 24 }: BlockRenderOptions = {},
): Promise<string> {
  const png = decodePng(pngBuffer);
  const output: string[] = [];

  for (let row = 0; row < rows; row += 1) {
    const line: string[] = [];
    for (let col = 0; col < cols; col += 1) {
      const upper = sampleRgb(png, col, row * 2, cols, rows * 2);
      const lower = sampleRgb(png, col, row * 2 + 1, cols, rows * 2);
      line.push(`${foregroundBackground(upper, lower)}▀`);
    }
    output.push(`${line.join("")}\x1b[0m`);
  }

  return `${output.join("\n")}\n`;
}
