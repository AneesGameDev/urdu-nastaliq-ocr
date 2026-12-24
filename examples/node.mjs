// Reads a picture of a printed Urdu page:  npm install urdu-nastaliq-ocr@github:AneesGameDev/urdu-nastaliq-ocr sharp
//                                          node node.mjs page.jpg
import sharp from 'sharp';
import { createReader } from 'urdu-nastaliq-ocr';

const { data, info } = await sharp(process.argv[2]).rotate().flatten({ background: '#fff' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const reader = await createReader();
const page = await reader.read({ data, width: info.width, height: info.height });
console.log(page.text);
console.error(`${page.lines.length} lines, confidence ${page.confidence.toFixed(0)}%`);
reader.close();
