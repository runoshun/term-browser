import pngjs from "pngjs";

const { PNG } = pngjs;

/**
 * @typedef {object} BlockRenderOptions
 * @property {number} cols Terminal columns available for block output.
 * @property {number} rows Terminal rows available for block output.
 */

/**
 * @typedef {object} RgbColor
 * @property {number} r Red channel, 0-255.
 * @property {number} g Green channel, 0-255.
 * @property {number} b Blue channel, 0-255.
 */

/**
 * @typedef {object} DecodedPng
 * @property {number} width
 * @property {number} height
 * @property {Uint8Array} data RGBA pixel data.
 */

/**
 * Render a PNG into ANSI half-block cells.
 *
 * @param {Buffer} pngBuffer PNG image bytes.
 * @param {BlockRenderOptions} options Terminal layout for the output.
 * @returns {Promise<string>} ANSI output ending with a line feed.
 */
export async function renderBlock(pngBuffer, { cols, rows }) {
  const png = PNG.sync.read(pngBuffer);
  const output = [];

  for (let row = 0; row < rows; row += 1) {
    const line = [];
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

/**
 * @param {DecodedPng} png Decoded source image.
 * @param {number} sampleX Horizontal sample index.
 * @param {number} sampleY Vertical sample index.
 * @param {number} totalX Horizontal sample count.
 * @param {number} totalY Vertical sample count.
 * @returns {RgbColor} Alpha-blended RGB color.
 */
function sample(png, sampleX, sampleY, totalX, totalY) {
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

/**
 * @param {number} channel Source color channel.
 * @param {number} alpha Source alpha, 0-1.
 * @returns {number} Channel blended over black.
 */
function blend(channel, alpha) {
  return Math.round(channel * alpha);
}
