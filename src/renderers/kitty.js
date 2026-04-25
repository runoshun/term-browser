export async function renderKitty(pngBuffer, { cols, rows } = {}) {
  const base64 = pngBuffer.toString('base64');
  const chunks = base64.match(/.{1,4096}/g) || [''];
  const placement = [
    positiveInteger(cols) ? `c=${cols}` : '',
    positiveInteger(rows) ? `r=${rows}` : ''
  ].filter(Boolean);
  return chunks.map((chunk, index) => {
    const more = index === chunks.length - 1 ? 0 : 1;
    const prefix = index === 0 ? ['a=T', 'f=100', 't=d', ...placement, `m=${more}`].join(',') : `m=${more}`;
    return `\x1b_G${prefix};${chunk}\x1b\\`;
  }).join('') + '\n';
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0;
}
