import {
  averageColor,
  decodePng,
  foreground,
  luminance,
  sampleRgb,
  type RgbColor,
} from "./raster.js";

type BrailleRenderOptions = {
  cols?: number | undefined;
  rows?: number | undefined;
};

const BRAILLE_DOTS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

export async function renderBraille(
  pngBuffer: Buffer,
  { cols = 80, rows = 24 }: BrailleRenderOptions = {},
): Promise<string> {
  const png = decodePng(pngBuffer);
  const output: string[] = [];
  const totalX = cols * 2;
  const totalY = rows * 4;

  for (let row = 0; row < rows; row += 1) {
    const line: string[] = [];
    for (let col = 0; col < cols; col += 1) {
      const samples: RgbColor[] = [];
      for (let y = 0; y < 4; y += 1) {
        for (let x = 0; x < 2; x += 1) {
          samples.push(sampleRgb(png, col * 2 + x, row * 4 + y, totalX, totalY));
        }
      }

      const threshold = samples.reduce((sum, color) => sum + luminance(color), 0) / samples.length;
      const lit: RgbColor[] = [];
      let mask = 0;
      for (let y = 0; y < 4; y += 1) {
        for (let x = 0; x < 2; x += 1) {
          const sample = samples[y * 2 + x];
          if (luminance(sample) >= threshold) {
            mask |= BRAILLE_DOTS[y][x];
            lit.push(sample);
          }
        }
      }

      line.push(
        mask ? `${foreground(averageColor(lit))}${String.fromCodePoint(0x2800 + mask)}` : " ",
      );
    }
    output.push(`${line.join("")}\x1b[0m`);
  }

  return `${output.join("\n")}\n`;
}
