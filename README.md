# Urdu Nastaliq OCR

Turns a scan or a phone photo of printed Urdu into text, in the browser or in Node. The models are under 2 MB, there is no
server, and there are no dependencies. The picture never leaves the device.

**Try it:** [editallpdf.com/ur/ocr-pdf](https://editallpdf.com/ur/ocr-pdf/) uses it for whole PDF files (Urdu page;
[the same tool in English](https://editallpdf.com/ocr-pdf/)).

![A photographed page of printed Urdu in Nastaliq](examples/photo.jpg)

What it writes for this picture:

```
انسانی حقوق کا عالمی منشور
اقوام متحدہ کی جنرل اسمبلی نے ۱۰ر دسمبر طفلہء کو "انسانی حقوق کا عالمی منشور" منظور کر کے
اس کا اعلان عام کیا۔ اگلے صفحات پر اس منشور کا مکمل متن درج ہے۔ اس تاریخی کارنامے کے
بعد اسمبلی نے اپنے تمام ممبر ممالک پر زور دیا کہ وہ بھی اپنے اپنے ہاں اس کا اعلان عام کریں
اور اس کی نشر و اشاعت میں حصہ لیں۔ مثلاً یہ کہ اسے نمایاں مقامات پر آویزاں کیا جائے۔ اور
خاص طور پر اسکولوں اور تعلیمی اداروں میں اسے پڑھ کر سنایا جائے اور اس کی تفصیلات واضح
کی جائیں، اور اس ضمن میں کسی ملک یا علاقے کی سیاسی حیثیت کے لحاظ سے کوئی امتیاز نہ برتا
```

The mistakes are both in the second line: the date sign after ۱۰, and the year ۱۹۴۸, which is printed inside the old sign for "year".

<div dir="rtl" lang="ur">

**اردو نستعلیق او سی آر:** یہ پروگرام چھپی ہوئی اردو کی تصویر یا سکین کو ایسے متن میں بدلتا ہے جسے آپ نقل اور تلاش کر سکتے ہیں۔ یہ آپ کے
اپنے براؤزر میں چلتا ہے اور تصویر کہیں نہیں بھیجی جاتی۔ یہ سب کے لیے مفت ہے۔ ہاتھ کی لکھائی نہیں پڑھتا۔

</div>

## Why

Nearly all Urdu is printed in Nastaliq, a slanting style in which words climb over each other and the spaces between them hardly
show. General OCR was not made for it. This library was made for nothing else.

## How well it reads

The Urdu text of the Universal Declaration of Human Rights (2,229 words), printed in five typefaces, as clean print and as phone photos.
Lower is better. Tesseract is version 5 in tesseract.js 7 with its standard Urdu model, given the same pictures.

| Typeface | Page | Word errors, this library | Word errors, Tesseract | Letter errors, this library | Letter errors, Tesseract |
| --- | --- | ---: | ---: | ---: | ---: |
| Noto Nastaliq Urdu | clean print, 300 DPI | **1.1%** | 59.3% | **0.2%** | 20.2% |
| | phone photo, 200 DPI | **1.1%** | 75.1% | **0.2%** | 39.1% |
| | poor photo, 150 DPI | **1.1%** | 140.7% | **0.2%** | 81.2% |
| Jameel Noori Nastaleeq | clean print, 300 DPI | **2.7%** | 82.3% | **0.4%** | 31.3% |
| | phone photo, 200 DPI | **2.5%** | 82.0% | **0.4%** | 33.7% |
| | poor photo, 150 DPI | **4.1%** | 127.9% | **1.4%** | 72.9% |
| Gulzar | clean print, 300 DPI | **0.9%** | 67.7% | **0.2%** | 27.2% |
| | phone photo, 200 DPI | **1.0%** | 73.1% | **0.3%** | 33.8% |
| | poor photo, 150 DPI | **0.9%** | 175.1% | **0.2%** | 100.3% |
| IranNastaliq, *never seen in training* | clean print, 300 DPI | **37.2%** | 101.3% | **13.2%** | 55.3% |
| | phone photo, 200 DPI | **38.2%** | 98.4% | **13.5%** | 58.9% |
| | poor photo, 150 DPI | **37.8%** | 174.4% | **13.9%** | 98.9% |
| Microsoft Sans Serif (Naskh), *never seen in training* | clean print, 300 DPI | **0.9%** | 5.7% | **0.2%** | 3.0% |
| | phone photo, 200 DPI | **1.4%** | 11.2% | **0.3%** | 7.2% |
| | poor photo, 150 DPI | **14.0%** | 66.9% | **5.0%** | 49.3% |

How to read this fairly:

- The first three typefaces were used in training (with other text), and the photos are made by a program. Real pages are harder. On three
  scanned pages of the Constitution of Pakistan, checked by hand, 97.4% of the words were right.
- **A Nastaliq typeface it does not know is a problem**, as the IranNastaliq rows show.
- A joined or split word counts as an error, and Nastaliq hides its spaces. That is most of what is left in the Noori rows.
- Errors can pass 100% because Tesseract also writes words where there is only grain. It might do better with pictures cleaned up for it.
- About 0.75 seconds a page on a desktop computer. Phones are slower.

Run it yourself: [`bench/run.mjs`](bench/run.mjs). What the networks are, what they learnt from and what they cannot do is in the
[model card](MODEL_CARD.md).

## Use it in a web page

No build step is needed:

```html
<script type="module">
  import { createReader, pixelsOf } from 'https://cdn.jsdelivr.net/gh/AneesGameDev/urdu-nastaliq-ocr@v1.0.0/dist/urdu-nastaliq-ocr.js';

  const reader = await createReader();
  const picture = document.querySelector('input[type=file]').files[0];
  const page = await reader.read(await pixelsOf(picture));
  console.log(page.text);
</script>
```

Better still, copy the folders `dist` and `model` to your own site, next to each other. A complete page is in
[`examples/browser.html`](examples/browser.html).

## Use it in a project

```
npm install github:AneesGameDev/urdu-nastaliq-ocr
```

```js
import { createReader } from 'urdu-nastaliq-ocr';

const reader = await createReader();
// Pixels as red, green, blue, alpha: ImageData in a browser, or from a library such as sharp in Node.
const page = await reader.read({ data, width, height });

for (const line of page.lines)
  for (const word of line.words) console.log(word.text, word.confidence, word.box); // box in pixels of your picture

reader.close();
```

- [`examples/node.mjs`](examples/node.mjs) reads a JPG or PNG file with sharp. Node 20 or newer.
- With a bundler, pass the place where you serve the models: `createReader({ models: '/urdu-model/' })`.
- `createReader({ workers: 2 })` limits the workers. In Node everything runs in one thread.
- For a PDF, draw each page as a picture first, for example with PDF.js, at 200 to 300 DPI.
- It needs WebAssembly SIMD, which every current browser has.
- If your site sets a Content-Security-Policy, allow `'wasm-unsafe-eval'` for scripts.

## Build

`npm install && npm run build` makes `dist/`, and `npm test` reads two test pages. The WebAssembly engine is one small C file,
[`engine/nn.c`](engine/nn.c); `npm run build:engine` compiles it with Zig.

## Help wanted

- Pages it reads badly. Please open an issue with the picture, but **only pages without private details**.
- Accuracy on real scans: old books, newspapers, court papers.
- Handwriting is out of reach of this model.

## Licence

[MIT](LICENSE), for the code, the models and the word list. Please also read the [credits](CREDITS.md). Made by PIXO LABS in Lahore for
[EditAllPDF](https://editallpdf.com).
