# Model card

Two small networks, made for one job: turning a picture of printed Urdu into text on the reader's own device.

| | Line finder | Line reader |
| --- | --- | --- |
| Job | Marks where lines of print run on a page | Turns one line into letters |
| Kind | Small U-Net of depthwise and pointwise convolutions | The same convolutions, two bidirectional LSTM layers, CTC |
| Input | A page, longest side 1440 pixels (2400 for tiny print) | A line, 64 pixels high |
| Weights | 0.11 million | 1.4 million |
| File | `model/finder.bin`, 0.24 MB, 16-bit whole numbers | `model/reader.bin`, 1.4 MB, 8-bit whole numbers |

`model/words.txt` holds 40,000 common Urdu words, grouped by how common they are. It is used to put the spaces right,
which Nastaliq print hardly shows, and to mend a misread word, but only when the print itself allows it.

## What it can read

- Printed Urdu in Nastaliq and Naskh, Urdu and Western digits, punctuation, and short pieces of English inside Urdu text.
- Scans and phone photos. Shadows, grain and a tilt of up to 8 degrees are corrected first.
- Pages with more than one column.

## What it cannot read

- **Handwriting.** It was never trained for it.
- **Decorative calligraphy**, and Nastaliq typefaces that are far from the usual ones. IranNastaliq, which it did not see in
  training, gives far more mistakes: see the table in the [README](README.md).
- **Vowel marks.** Zabar, zer and pesh are left out of the text.
- Whole pages in English, Arabic or another language. Use Tesseract for those.
- Tables are read line by line. Nothing tells you where the cells were.

Do not use the text without checking it where a wrong digit or name matters: identity papers, court papers, medicine, money.

## Training

- Only made-up pages were used, drawn with HarfBuzz and FreeType and then spoiled like scans and photos: blur, grain, uneven
  light, tilt, faded ink, JPEG marks. No real document of any person was used.
- Text: [Makhzan](https://github.com/zeerakahmed/makhzan) (Urdu essays and articles, used with the permission its owners give for
  development; the text itself is not here and must not be republished) and the Urdu sentences of
  [Common Voice](https://github.com/common-voice/common-voice) (public domain, CC0). About 136,000 lines.
- Typefaces: Noto Nastaliq Urdu, Gulzar, Beaconhouse Nastaliq, Jameel Noori Nastaleeq, Mehr Nastaliq, and for Naskh Noto Naskh Arabic,
  Noto Sans Arabic, Scheherazade New, Amiri, Lateef, Harmattan, Markazi Text, Vazirmatn, Mirza, Times New Roman, Arial, Tahoma and
  Segoe UI. No typeface is part of this repository.
- The line finder also saw pages in about thirty other languages, so that it finds lines of print in any script.
- One graphics card (RTX 3060): 54,000 steps for the reader, 18,000 for the finder. December 2026.

## How it was tested

- [`bench/`](bench) prints the Urdu text of the Universal Declaration of Human Rights and counts the mistakes. We did not put the
  declaration into the training text: of 328 pieces of six words from it, 3 also appear there.
- A real scan: three pages of the Constitution of Pakistan in Urdu (a black-and-white scan, 1,032 words with numbers and footnotes),
  checked by hand on 11 December 2026: 97.4% of the words were right. Two of the three pages were also looked at while the reader was
  being tuned; the third was not, and gave 97.1%.

These are our own tests. If you try it on your own pages, we would like to hear the numbers, good or bad.
