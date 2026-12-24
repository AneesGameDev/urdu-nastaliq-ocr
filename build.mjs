// Bundles src/ into dist/ (two small files without dependencies) and writes the type definitions.
// The result is kept in the repository, so nobody has to build to use it.
import { execFileSync } from 'node:child_process';
import { copyFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
rmSync(join(here, 'dist'), { recursive: true, force: true });
for (const [from, to] of [['index', 'urdu-nastaliq-ocr'], ['worker', 'worker']])
  await build({
    entryPoints: [join(here, `src/${from}.ts`)],
    outfile: join(here, `dist/${to}.js`),
    bundle: true,
    format: 'esm',
    target: 'es2022',
    charset: 'utf8',
    external: ['node:fs/promises'],
    minifySyntax: true,
    legalComments: 'none',
    banner: { js: '/*! Urdu Nastaliq OCR | MIT licence | PIXO LABS (SMC-Private) Limited, https://editallpdf.com */' },
  });
const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript')), 'tsc.js');
execFileSync(process.execPath, [tsc, '-p', here], { stdio: 'inherit' });
copyFileSync(join(here, 'src/types.d.ts'), join(here, 'dist/urdu-nastaliq-ocr.d.ts'));
