/**
 * @typedef {object} Iterm2RenderOptions
 * @property {number} [cols] Requested terminal column width for the inline image.
 * @property {number} [rows] Requested terminal row height for the inline image.
 */

/**
 * Render a PNG using iTerm2's inline image escape sequence.
 *
 * @param {Buffer} pngBuffer PNG image bytes.
 * @param {Iterm2RenderOptions} [options] Optional terminal dimensions.
 * @returns {Promise<string>} iTerm2 escape sequence ending with a line feed.
 */
export async function renderIterm2(pngBuffer, { cols, rows } = {}) {
  const base64 = pngBuffer.toString('base64');
  const dimensions = [
    positiveInteger(cols) ? `width=${cols}` : '',
    positiveInteger(rows) ? `height=${rows}` : ''
  ].filter(Boolean);
  return `\x1b]1337;File=inline=1;${dimensions.join(';')}${dimensions.length ? ';' : ''}preserveAspectRatio=1;size=${pngBuffer.length}:${base64}\x07\n`;
}

/**
 * @param {unknown} value Value to test.
 * @returns {boolean} Whether the value is a positive integer.
 */
function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0;
}
