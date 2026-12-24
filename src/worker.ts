// Reads lines of Urdu print for reader.ts.
import { Nets } from './nets';

type In = { module: WebAssembly.Module; model: ArrayBuffer } | { id: number; px: Float32Array; w: number };

let nets: Nets | null = null;
self.onmessage = (e: MessageEvent<In>) => {
  const m = e.data;
  if ('module' in m) {
    try {
      nets = new Nets(m.module, m.model);
    } catch {
      nets = null;
    }
    return;
  }
  try {
    const r = nets!.read(m.px, m.w);
    (self as unknown as Worker).postMessage({ id: m.id, ...r }, [r.best.buffer as ArrayBuffer, r.prob.buffer as ArrayBuffer, r.log.buffer as ArrayBuffer]);
  } catch {
    (self as unknown as Worker).postMessage({ id: m.id });
  }
};
