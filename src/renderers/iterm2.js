export async function renderIterm2(pngBuffer, { cols, rows } = {}) {
  const base64 = pngBuffer.toString('base64');
  const dimensions = [
    positiveInteger(cols) ? `width=${cols}` : '',
    positiveInteger(rows) ? `height=${rows}` : ''
  ].filter(Boolean);
  return `\x1b]1337;File=inline=1;${dimensions.join(';')}${dimensions.length ? ';' : ''}preserveAspectRatio=1;size=${pngBuffer.length}:${base64}\x07\n`;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0;
}
