import pngjs from "pngjs";

const { PNG } = pngjs;

type BlockRenderOptions = {
  cols?: number | undefined;
  rows?: number | undefined;
};

type RgbColor = {
  b: number;
  g: number;
  r: number;
};

type DecodedPng = {
  data: Uint8Array;
  height: number;
  width: number;
};

export async function renderBlock(
  pngBuffer: Buffer,
  { cols = 80, rows = 24 }: BlockRenderOptions = {},
): Promise<string> {
  const png = PNG.sync.read(pngBuffer);
  const output: string[] = [];

  for (let row = 0; row < rows; row += 1) {
    const line: string[] = [];
    for (let col = 0; col < cols; col += 1) {
      const upper = sample(png, col, row * 2, cols, rows * 2);
      const lower = sample(png, col, row * 2 + 1, cols, rows * 2);
      line.push(
        `\x1b[38;2;${upper.r};${upper.g};${upper.b}m\x1b[48;2;${lower.r};${lower.g};${lower.b}m▀`,
      );
    }
    output.push(`${line.join("")}\x1b[0m`);
  }

  return `${output.join("\n")}\n`;
}

function sample(
  png: DecodedPng,
  sampleX: number,
  sampleY: number,
  totalX: number,
  totalY: number,
): RgbColor {
  const x = Math.min(
    png.width - 1,
    Math.max(0, Math.floor(((sampleX + 0.5) / totalX) * png.width)),
  );
  const y = Math.min(
    png.height - 1,
    Math.max(0, Math.floor(((sampleY + 0.5) / totalY) * png.height)),
  );
  const index = (png.width * y + x) * 4;
  const alpha = png.data[index + 3] / 255;
  return {
    r: blend(png.data[index], alpha),
    g: blend(png.data[index + 1], alpha),
    b: blend(png.data[index + 2], alpha),
  };
}

function blend(channel: number, alpha: number): number {
  return Math.round(channel * alpha);
}
