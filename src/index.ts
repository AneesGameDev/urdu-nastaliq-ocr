// Urdu Nastaliq OCR: reads printed Urdu from a picture, in the browser or in Node, without sending it anywhere.
import { preparePage } from './prepare';
import { createUrdu, type UrduEngine, type UrduFiles } from './reader';
import { parseWords } from './spaces';

/** Pixels of a picture, four bytes each (red, green, blue, alpha). The browser's ImageData is one of these. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** A rectangle in pixels of the picture that was given. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Word {
  text: string;
  box: Box;
  /** How sure the reader is, from 0 to 100. */
  confidence: number;
}

export interface Line {
  text: string;
  box: Box;
  confidence: number;
  /** In reading order: the first word of an Urdu line is the one furthest to the right. */
  words: Word[];
}

export interface Page {
  /** The whole page, one line of print on each line. */
  text: string;
  confidence: number;
  lines: Line[];
}

export interface Options {
  /** Folder of nn.wasm, reader.bin, finder.bin and words.txt. Usually not needed: they are found next to this file. */
  models?: string | URL;
  /** How many workers share the reading. In Node, and where workers cannot start, everything runs in the calling thread. */
  workers?: number;
}

export interface UrduReader {
  /** Reads one page. `onProgress` hears how much is done, from 0 to 1. */
  read(picture: Pixels, onProgress?: (done: number) => void): Promise<Page>;
  /** Stops the workers. */
  close(): void;
}

async function load(name: string, folder: URL): Promise<Uint8Array> {
  const url = new URL(name, folder);
  if (url.protocol === 'file:') {
    const fs = (await import(/* webpackIgnore: true */ /* @vite-ignore */ 'node:fs/promises' as string)) as { readFile(u: URL): Promise<Uint8Array> };
    return fs.readFile(url);
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.href} answered ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

const whole = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

/** Loads the models (under 2 MB) and gets ready to read. One reader can read any number of pages, one after the other. */
export async function createReader(options: Options = {}): Promise<UrduReader> {
  const here = new URL('../model/', import.meta.url);
  const folder = options.models === undefined ? here : new URL(String(options.models).replace(/\/?$/, '/'), typeof location === 'undefined' ? here : location.href);
  const [wasm, model, finder, words] = await Promise.all(['nn.wasm', 'reader.bin', 'finder.bin', 'words.txt'].map((f) => load(f, folder)));
  const files: UrduFiles = {
    module: await WebAssembly.compile(whole(wasm!)),
    model: whole(model!),
    finder: whole(finder!),
    words: parseWords(new TextDecoder().decode(words)),
  };
  const cores = typeof navigator === 'undefined' ? 1 : (navigator.hardwareConcurrency ?? 2);
  const engine: UrduEngine = createUrdu(files, options.workers ?? Math.max(1, Math.min(4, cores - 1)));
  let last: Promise<unknown> = Promise.resolve();
  return {
    read(picture, onProgress) {
      const job = last.then(() => readPage(engine, picture, onProgress));
      last = job.catch(() => undefined);
      return job;
    },
    close: () => engine.terminate(),
  };
}

async function readPage(engine: UrduEngine, picture: Pixels, onProgress?: (done: number) => void): Promise<Page> {
  const { width, height, data } = picture;
  if (!(width > 0 && height > 0) || data.length < width * height * 4) throw new Error('expected width x height pixels of four bytes each');
  // Crooked pages are turned straight first; the boxes are given in the picture as it came.
  const page = preparePage(data, width, height);
  const back = (b: Box): Box => {
    if (!page.angle) return { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
    const at = [page.toSource(b.x0, b.y0), page.toSource(b.x1, b.y0), page.toSource(b.x0, b.y1), page.toSource(b.x1, b.y1)];
    return { x0: Math.min(...at.map((p) => p.x)), y0: Math.min(...at.map((p) => p.y)), x1: Math.max(...at.map((p) => p.x)), y1: Math.max(...at.map((p) => p.y)) };
  };
  const r = await engine.recognize(page, onProgress);
  return {
    text: r.text,
    confidence: r.confidence,
    lines: r.lines.map((l) => ({
      text: l.text,
      box: back(l.box),
      confidence: l.confidence,
      words: l.words.map((w) => ({ text: w.text, box: back(w), confidence: w.confidence })),
    })),
  };
}

/** The pixels of a picture file, an <img>, a canvas or an ImageBitmap (browsers only). Very large pictures are made smaller. */
export async function pixelsOf(source: Blob | CanvasImageSource, longestSide = 5000): Promise<Pixels> {
  const bitmap = await createImageBitmap(source as ImageBitmapSource);
  const k = Math.min(1, longestSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * k));
  const height = Math.max(1, Math.round(bitmap.height * k));
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  // A see-through picture is read as ink on white paper.
  g.fillStyle = '#fff';
  g.fillRect(0, 0, width, height);
  g.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return g.getImageData(0, 0, width, height);
}
