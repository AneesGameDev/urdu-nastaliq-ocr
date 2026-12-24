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
  /** Folder of nn.wasm, reader.bin, finder.bin and words.txt. Usually not needed: they are found next to the package. */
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

/** Loads the models (under 2 MB) and gets ready to read. */
export function createReader(options?: Options): Promise<UrduReader>;

/** The pixels of a picture file, an <img>, a canvas or an ImageBitmap (browsers only). */
export function pixelsOf(source: Blob | CanvasImageSource, longestSide?: number): Promise<Pixels>;
