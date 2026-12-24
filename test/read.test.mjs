import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { createReader } from '../dist/urdu-nastaliq-ocr.js';
import { readPng } from './png.mjs';

const at = (f) => new URL(`pages/${f}`, import.meta.url);
const words = (s) => s.replace(/[\u064B-\u0653\u0670]/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const want = words(readFileSync(at('text.txt'), 'utf8'));

let reader;
before(async () => (reader = await createReader()));
after(() => reader.close());

for (const [file, least] of [['clean.png', 0.95], ['photo.png', 0.95]])
  test(`reads ${file}`, async () => {
    const picture = readPng(at(file));
    let done = 0;
    const page = await reader.read(picture, (p) => {
      assert.ok(p >= done && p <= 1);
      done = p;
    });
    const have = words(page.text);
    const right = want.filter((w) => {
      const i = have.indexOf(w);
      if (i >= 0) have.splice(i, 1);
      return i >= 0;
    }).length;
    assert.ok(right / want.length > least, `${((100 * right) / want.length).toFixed(1)}% of the words`);
    for (const line of page.lines)
      for (const { box, confidence, text } of line.words) {
        assert.ok(text.length > 0 && confidence >= 0 && confidence <= 100);
        assert.ok(box.x1 > box.x0 && box.y1 > box.y0 && box.x1 > 0 && box.x0 < picture.width && box.y1 > 0 && box.y0 < picture.height);
      }
    // Urdu runs from right to left.
    const long = page.lines.find((l) => l.words.length > 4);
    assert.ok(long.words[0].box.x0 > long.words[1].box.x0);
  });

test('an empty page gives no text', async () => {
  const page = await reader.read({ width: 600, height: 800, data: new Uint8Array(600 * 800 * 4).fill(255) });
  assert.equal(page.text, '');
  assert.deepEqual(page.lines, []);
});

test('says so when the pixels do not fit the size', async () => {
  await assert.rejects(reader.read({ width: 10, height: 10, data: new Uint8Array(10) }), /four bytes/);
});
