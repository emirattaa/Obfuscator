/* Web Worker: runs Luau obfuscation + Rust WASM off the main UI thread (zero DOM/CDN deps) */
importScripts('./obfuscator_engine.js');

let wasmCore = null;
let wasmInitAttempted = false;

async function ensureWasm() {
  if (wasmInitAttempted) return wasmCore;
  wasmInitAttempted = true;
  try {
    const mod = await import('../pkg/rust_core.js');
    await mod.default();
    wasmCore = {
      encrypt_vm_payload: mod.encrypt_vm_payload,
      base64_encode_custom: mod.base64_encode_custom,
      compute_vm_hash: mod.compute_vm_hash,
      encode_proto_instructions: mod.encode_proto_instructions,
      shuffle_u8_array: mod.shuffle_u8_array
    };
  } catch (_) {
    wasmCore = null;
  }
  return wasmCore;
}

self.onmessage = async function (e) {
  const msg = e.data || {};
  const { id, type } = msg;

  if (type === 'init') {
    const w = await ensureWasm();
    self.postMessage({ id, type: 'init_done', wasmReady: Boolean(w) });
    return;
  }

  if (type === 'obfuscate') {
    try {
      const w = await ensureWasm();
      const t0 = performance.now();
      const opts = Object.assign({}, msg.options || {}, { wasmCore: w });
      const output = self.LuauObfuscator.obfuscate(msg.source, opts);
      const dt = (performance.now() - t0).toFixed(1);
      self.postMessage({ id, type: 'obfuscate_ok', output, dt, wasmReady: Boolean(w) });
    } catch (err) {
      self.postMessage({
        id,
        type: 'obfuscate_err',
        error: err && err.message ? err.message : String(err)
      });
    }
  }
};
