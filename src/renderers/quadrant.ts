import {
  averageColor,
  decodePng,
  foregroundBackground,
  luminance,
  sampleRgb,
  type RgbColor,
} from "./raster.js";

type QuadrantRenderOptions = {
  cols?: number | undefined;
  rows?: number | undefined;
};

const QUADRANT_GLYPHS = [
  " ",
  "▘",
  "▝",
  "▀",
  "▖",
  "▌",
  "▞",
  "▛",
  "▗",
  "▚",
  "▐",
  "▜",
  "▄",
  "▙",
  "▟",
  "█",
];

export async function renderQuadrant(
  pngBuffer: Buffer,
  { cols = 80, rows = 24 }: QuadrantRenderOptions = {},
): Promise<string> {
  const png = decodePng(pngBuffer);
  const output: string[] = [];
  const totalX = cols * 2;
  const totalY = rows * 2;

  for (let row = 0; row < rows; row += 1) {
    const line: string[] = [];
    for (let col = 0; col < cols; col += 1) {
      const samples = [
        sampleRgb(png, col * 2, row * 2, totalX, totalY),
        sampleRgb(png, col * 2 + 1, row * 2, totalX, totalY),
        sampleRgb(png, col * 2, row * 2 + 1, totalX, totalY),
        sampleRgb(png, col * 2 + 1, row * 2 + 1, totalX, totalY),
      ];
      const threshold = samples.reduce((sum, color) => sum + luminance(color), 0) / samples.length;
      const foregroundSamples: RgbColor[] = [];
      const backgroundSamples: RgbColor[] = [];
      let mask = 0;

      for (let index = 0; index < samples.length; index += 1) {
        const sample = samples[index];
        if (luminance(sample) >= threshold) {
          mask |= 1 << index;
          foregroundSamples.push(sample);
        } else {
          backgroundSamples.push(sample);
        }
      }

      const fg = averageColor(foregroundSamples.length ? foregroundSamples : samples);
      const bg = averageColor(backgroundSamples.length ? backgroundSamples : samples);
      line.push(`${foregroundBackground(fg, bg)}${QUADRANT_GLYPHS[mask]}`);
    }
    output.push(`${line.join("")}\x1b[0m`);
  }

  return `${output.join("\n")}\n`;
}
