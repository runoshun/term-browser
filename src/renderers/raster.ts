import pngjs from "pngjs";

const { PNG } = pngjs;

export type RgbColor = {
  b: number;
  g: number;
  r: number;
};

export type DecodedPng = {
  data: Uint8Array;
  height: number;
  width: number;
};

export function decodePng(pngBuffer: Buffer): DecodedPng {
  return PNG.sync.read(pngBuffer);
}

export function sampleRgb(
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

export function averageColor(colors: RgbColor[]): RgbColor {
  if (colors.length === 0) return { b: 0, g: 0, r: 0 };
  const total = colors.reduce(
    (sum, color) => ({
      b: sum.b + color.b,
      g: sum.g + color.g,
      r: sum.r + color.r,
    }),
    { b: 0, g: 0, r: 0 },
  );
  return {
    b: Math.round(total.b / colors.length),
    g: Math.round(total.g / colors.length),
    r: Math.round(total.r / colors.length),
  };
}

export function luminance(color: RgbColor): number {
  return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
}

export function foreground(color: RgbColor): string {
  return `\x1b[38;2;${color.r};${color.g};${color.b}m`;
}

export function foregroundBackground(foregroundColor: RgbColor, backgroundColor: RgbColor): string {
  return `${foreground(foregroundColor)}\x1b[48;2;${backgroundColor.r};${backgroundColor.g};${backgroundColor.b}m`;
}

function blend(channel: number, alpha: number): number {
  return Math.round(channel * alpha);
}
