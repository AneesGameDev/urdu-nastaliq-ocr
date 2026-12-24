// Compiles nn.c to model/nn.wasm with Zig's C compiler. Only needed after changing nn.c: the result is in the repository.
// Get Zig with `pip install ziglang`, then: ZIG="python -m ziglang" node engine/build.mjs
import { execSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const wasm = join(here, '../model/nn.wasm');
execSync(
  `${process.env.ZIG ?? 'zig'} cc -target wasm32-freestanding -O3 -msimd128 -ffast-math -fno-exceptions -nostdlib -mbulk-memory -fno-sanitize=all -Wl,--no-entry -Wl,--export-dynamic -Wl,-z,stack-size=65536 -Wl,--initial-memory=1048576 -Wl,--max-memory=1073741824 -Wl,--strip-all -o "${wasm}" "${join(here, 'nn.c')}"`,
  { stdio: 'inherit' },
);
console.log('nn.wasm', statSync(wasm).size, 'bytes');
