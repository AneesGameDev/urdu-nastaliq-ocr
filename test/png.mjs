// Just enough of PNG for the test pages: eight-bit grey, not interlaced.
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

export function readPng(file) {
  const f = readFileSync(file);
  const width = f.readUInt32BE(16);
  const height = f.readUInt32BE(20);
  if (f[24] !== 8 || f[25] !== 0 || f[28] !== 0) throw new Error('only eight-bit grey');
  const parts = [];
  for (let at = 8; at < f.length; at += 12 + f.readUInt32BE(at))
    if (f.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(f.subarray(at + 8, at + 8 + f.readUInt32BE(at)));
  const raw = inflateSync(Buffer.concat(parts));
  const grey = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const kind = raw[y * (width + 1)];
    for (let x = 0; x < width; x++) {
      const left = x ? grey[y * width + x - 1] : 0;
      const up = y ? grey[(y - 1) * width + x] : 0;
      const corner = x && y ? grey[(y - 1) * width + x - 1] : 0;
      let guess = 0;
      if (kind === 1) guess = left;
      else if (kind === 2) guess = up;
      else if (kind === 3) guess = (left + up) >> 1;
      else if (kind === 4) {
        const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      grey[y * width + x] = raw[y * (width + 1) + 1 + x] + guess;
    }
  }
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let i = 0; i < grey.length; i++) data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = grey[i];
  return { width, height, data };
}
