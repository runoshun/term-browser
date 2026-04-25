import pngjs from 'pngjs';

const { PNG } = pngjs;

export async function renderBlock(pngBuffer, { cols, rows }) {
  const png = PNG.sync.read(pngBuffer);
  const output = [];

  for (let row = 0; row < rows; row += 1) {
    let line = '';
    for (let col = 0; col < cols; col += 1) {
      const upper = sample(png, col, row * 2, cols, rows * 2);
      const lower = sample(png, col, row * 2 + 1, cols, rows * 2);
      line += `\x1b[38;2;${upper.r};${upper.g};${upper.b}m\x1b[48;2;${lower.r};${lower.g};${lower.b}m▀`;
    }
    output.push(`${line}\x1b[0m`);
  }

  return `${output.join('\n')}\n`;
}

function sample(png, sampleX, sampleY, totalX, totalY) {
  const x = Math.min(png.width - 1, Math.max(0, Math.floor(((sampleX + 0.5) / totalX) * png.width)));
  const y = Math.min(png.height - 1, Math.max(0, Math.floor(((sampleY + 0.5) / totalY) * png.height)));
  const index = (png.width * y + x) * 4;
  const alpha = png.data[index + 3] / 255;
  return {
    r: blend(png.data[index], alpha),
    g: blend(png.data[index + 1], alpha),
    b: blend(png.data[index + 2], alpha)
  };
}

function blend(channel, alpha) {
  return Math.round(channel * alpha);
}
