// Prints the Urdu text of the Universal Declaration of Human Rights in several typefaces, spoils the pages the way phone
// photos are spoiled, reads them with this library and with Tesseract, and counts the mistakes.
//
//   npm install --no-save playwright tesseract.js && npx playwright install chromium
//   node bench/run.mjs                       -> bench/results.md and bench/results.json
//   FONTS=noto,gulzar PAGES=2 node bench/run.mjs   (a quick look)
//
// Put the font files in bench/fonts/ first: see bench/FONTS.md.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const { chromium } = await import('playwright');
const { createWorker } = await import('tesseract.js');

const FONTS = {
  noto: { name: 'Noto Nastaliq Urdu', file: 'NotoNastaliqUrdu.ttf', height: 2.5, seen: true },
  noori: { name: 'Jameel Noori Nastaleeq', file: 'JameelNooriNastaleeq.ttf', height: 2.1, seen: true },
  gulzar: { name: 'Gulzar', file: 'Gulzar.ttf', height: 2.5, seen: true },
  iran: { name: 'IranNastaliq', file: 'IranNastaliq.ttf', height: 1.9, size: 27, seen: false },
  sans: { name: 'Microsoft Sans Serif (Naskh)', file: 'MicrosoftSansSerif.ttf', height: 1.8, seen: false },
};
const KINDS = [
  { name: 'clean print, 300 DPI', w: 2480, h: 3508 },
  { name: 'phone photo, 200 DPI', w: 1654, h: 2339, photo: true },
  { name: 'poor photo, 150 DPI', w: 1240, h: 1754, photo: true, hard: true },
];
const only = process.env.FONTS?.split(',');
const most = Number(process.env.PAGES ?? 99);
const fonts = Object.entries(FONTS).filter(([k, f]) => (!only || only.includes(k)) && existsSync(join(here, 'fonts', f.file)));
const text = readFileSync(join(here, 'udhr-urdu.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));

// ---------- scoring ----------
/** One spelling for what looks the same in print; vowel marks are left out, because most Urdu is printed without them. */
const plain = (s) =>
  s
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u0640\u064B-\u0653\u0656-\u065F\u0670]/g, '')
    .replace(/[\u064A\u0649]/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/\u0647/g, '\u06C1')
    .replace(/\u0629/g, '\u06C3')
    .replace(/[\u0660-\u0669]/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0x90))
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
const wordsOf = (s) => plain(s).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
/** How many insertions, deletions and changes turn one list into the other. */
function mistakes(want, got) {
  let prev = Int32Array.from({ length: got.length + 1 }, (_, i) => i);
  let cur = new Int32Array(got.length + 1);
  for (let i = 1; i <= want.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= got.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (want[i - 1] === got[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[got.length];
}

// ---------- pages ----------
const css = (f) =>
  `@font-face{font-family:F;src:url(data:font/ttf;base64,${readFileSync(join(here, 'fonts', f.file)).toString('base64')})}` +
  `body{margin:0;background:#fff;color:#111;width:794px;box-sizing:border-box;padding:70px 76px;font:${f.size ?? 20}px/${f.height} F}p{margin:0 0 14px}`;

/** Splits the text into pages that hold it in this typeface: a list of paragraphs for each page. */
async function paginate(browser, f) {
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
  await page.setContent(`<meta charset="utf-8"><style>${css(f)}</style><body dir="rtl" lang="ur"></body>`);
  const pages = await page.evaluate(async (paras) => {
    await document.fonts.load('20px F', 'اردو');
    const out = [[]];
    for (const t of paras) {
      const p = document.createElement('p');
      p.textContent = t;
      document.body.append(p);
      if (p.getBoundingClientRect().bottom > 1123 - 60 && out.at(-1).length) {
        document.body.replaceChildren(p);
        out.push([]);
      }
      out.at(-1).push(t);
    }
    return out;
  }, text);
  await page.close();
  return pages;
}

/** Draws a page; a photo gets paper tint, a small tilt, blur, uneven light and grain. */
async function draw(browser, f, paras, kind) {
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: kind.w / 794 });
  await page.setContent(`<meta charset="utf-8"><style>${css(f)}</style><body dir="rtl" lang="ur">${paras.map((p) => `<p>${p}</p>`).join('')}</body>`);
  await page.evaluate(() => document.fonts.ready);
  const clean = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 794, height: 1123 } });
  const out = await page.evaluate(
    async ({ src, w, h, photo, hard }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d');
      g.fillStyle = '#f4f1e8';
      g.fillRect(0, 0, w, h);
      g.save();
      if (photo) {
        g.translate(w / 2, h / 2);
        g.rotate(hard ? -0.022 : 0.006);
        g.translate(-w / 2, -h / 2);
        g.filter = hard ? 'blur(0.9px)' : 'blur(0.6px)';
        g.globalCompositeOperation = 'multiply';
      }
      g.drawImage(img, 0, 0, w, h);
      g.restore();
      if (photo) {
        const d = g.getImageData(0, 0, w, h);
        let seed = 12345;
        const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
        for (let y = 0; y < h; y++) {
          const light = 1 - (hard ? 0.35 : 0.1) * (y / h);
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            const n = rnd() * (hard ? 34 : 14);
            const l = light * (1 - 0.06 * (x / w));
            for (let k = 0; k < 3; k++) d.data[i + k] = d.data[i + k] * l + n;
          }
        }
        g.putImageData(d, 0, 0);
      }
      return c.toDataURL('image/jpeg', hard ? 0.7 : 0.9).split(',')[1];
    },
    { src: `data:image/png;base64,${clean.toString('base64')}`, ...kind },
  );
  await page.close();
  return Buffer.from(out, 'base64');
}

// ---------- run ----------
const TYPES = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html' };
const server = createServer((q, a) => {
  const f = normalize(join(root, decodeURIComponent(q.url.split('?')[0])));
  if (!f.startsWith(root) || !existsSync(f) || !extname(f)) return a.writeHead(q.url === '/' ? 200 : 404, { 'content-type': 'text/html' }).end('');
  a.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
}).listen(0);
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL });
const reader = await browser.newPage();
await reader.goto(`http://localhost:${server.address().port}/`);
await reader.evaluate(async () => {
  const { createReader, pixelsOf } = await import('/dist/urdu-nastaliq-ocr.js');
  const r = await createReader();
  window.readPage = async (b64) => {
    const px = await pixelsOf(await (await fetch(`data:image/jpeg;base64,${b64}`)).blob());
    const t = performance.now();
    const page = await r.read(px);
    return { text: page.text, ms: performance.now() - t };
  };
});

const lanes = Math.max(1, Math.min(4, Math.floor(cpus().length / 3)));
const tess = await Promise.all(Array.from({ length: lanes }, () => createWorker('urd')));
const jobs = [];
for (const [key, f] of fonts) {
  const pages = (await paginate(browser, f)).slice(0, most);
  for (const kind of KINDS) pages.forEach((paras, n) => jobs.push({ key, f, kind, paras, n }));
}
console.log(jobs.length, 'pages');
if (process.env.KEEP) mkdirSync(join(here, 'pages'), { recursive: true });
const sums = new Map();
let mine = Promise.resolve();
await Promise.all(
  tess.map(async (t) => {
    for (let job; (job = jobs.shift()); ) {
      const jpg = await draw(browser, job.f, job.paras, job.kind);
      const want = job.paras.join(' ');
      const tag = `${job.key}-${job.kind.hard ? 'poor' : job.kind.photo ? 'photo' : 'clean'}-${job.n + 1}`;
      // This library takes its turns alone, so that its times are its own.
      const turn = mine.then(() => reader.evaluate((b) => window.readPage(b), jpg.toString('base64')));
      mine = turn;
      const [ours, theirs] = [await turn, (await t.recognize(jpg)).data.text];
      if (process.env.KEEP) {
        writeFileSync(join(here, 'pages', `${tag}.jpg`), jpg);
        writeFileSync(join(here, 'pages', `${tag}.txt`), `${want}\n\n${ours.text}\n\n${theirs}`);
      }
      const id = `${job.f.name}|${job.kind.name}`;
      const s = sums.get(id) ?? { font: job.f.name, seen: job.f.seen, kind: job.kind.name, pages: 0, words: 0, letters: 0, ms: 0, ours: [0, 0], tesseract: [0, 0] };
      sums.set(id, s);
      s.pages++;
      s.words += wordsOf(want).length;
      s.letters += [...plain(want)].length;
      s.ms += ours.ms;
      for (const [who, got] of [['ours', ours.text], ['tesseract', theirs]]) {
        s[who][0] += mistakes(wordsOf(want), wordsOf(got));
        s[who][1] += mistakes([...plain(want)], [...plain(got)]);
      }
    }
  }),
);
await Promise.all(tess.map((t) => t.terminate()));
await browser.close();
server.close();

const rate = (wrong, all) => `${((100 * wrong) / all).toFixed(1)}%`;
const order = [...sums.values()].sort((a, b) => Object.values(FONTS).findIndex((f) => f.name === a.font) - Object.values(FONTS).findIndex((f) => f.name === b.font) || KINDS.findIndex((k) => k.name === a.kind) - KINDS.findIndex((k) => k.name === b.kind));
const md = [
  '| Typeface | Page | Words | Word errors, this library | Word errors, Tesseract | Letter errors, this library | Letter errors, Tesseract |',
  '| --- | --- | ---: | ---: | ---: | ---: | ---: |',
  ...order.map((s) => `| ${s.font}${s.seen ? '' : ' (not in the training)'} | ${s.kind} | ${s.words} | **${rate(s.ours[0], s.words)}** | ${rate(s.tesseract[0], s.words)} | **${rate(s.ours[1], s.letters)}** | ${rate(s.tesseract[1], s.letters)} |`),
];
writeFileSync(join(here, 'results.md'), md.join('\n') + '\n');
writeFileSync(join(here, 'results.json'), JSON.stringify(order, null, 1) + '\n');
console.log(md.join('\n'));
const all = order.reduce((s, x) => s + x.ms, 0) / order.reduce((s, x) => s + x.pages, 0);
console.log(`this library: ${(all / 1000).toFixed(2)} s a page`);
