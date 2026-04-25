import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from '../src/options.js';
import { renderIterm2 } from '../src/renderers/iterm2.js';
import { renderKitty } from '../src/renderers/kitty.js';

test('parseArgs handles smoke options', () => {
  const options = parseArgs(['examples/demo.html', '--once', '--no-display', '--cols', '80', '--rows', '24']);
  assert.equal(options.target, 'examples/demo.html');
  assert.equal(options.frames, 1);
  assert.equal(options.display, false);
  assert.equal(options.cols, 80);
  assert.equal(options.rows, 24);
});

test('parseArgs rejects sixel later but accepts it as a renderer option', () => {
  const options = parseArgs(['https://example.com', '--renderer', 'sixel']);
  assert.equal(options.renderer, 'sixel');
});

test('renderer escape output is generated from a buffer', async () => {
  const buffer = Buffer.from('not-a-real-png');
  assert.match(await renderKitty(buffer, { cols: 80, rows: 20 }), /^\x1b_Ga=T,f=100,t=d,c=80,r=20,m=0;/);
  assert.match(await renderIterm2(buffer, { cols: 80, rows: 20 }), /^\x1b]1337;File=inline=1;width=80;height=20;/);
});
