// armtest.mjs file.wasm [rounds] [seed] [kind]: translated ARM64 code against the interpreter, in the page's program itself (core/src/a64/jit/wtest.rs).
// FROM=n: only from round n on; DUMP=file: the last unit, to look at; KINDS=1 with a kind (1 is the first in wtest.rs): how much of it has code of its own.
// Random programs with random registers and memory; prints those that come out differently, and how much of each kind of instruction is translated.
import { readFileSync, writeFileSync } from 'node:fs'
const [file, rounds = '20000', seed = '1', kind = '0'] = process.argv.slice(2)
let ex, bad = 0
// (without FUSED=1 as in a browser that cannot multiply and add in one step)
const slots = [], env = new Proxy({
  // units go where older ones were: only the last few are in use
  js_make: (p, n) => {
    try {
      const e = { m: ex.memory, t: ex.__indirect_function_table }; for (const k in ex) if (k.startsWith('wj_')) e[k.slice(3)] = ex[k]
      if (process.env.DUMP) writeFileSync(process.env.DUMP, new Uint8Array(ex.memory.buffer, p, n))
      const f = Object.values(new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(ex.memory.buffer, p, n).slice()), { e }).exports)
      if (slots.length < 64) slots.push(e.t.grow(1)); const at = slots[js++ % 64]; e.t.set(at, f[0]); return at
    } catch (x) { if (bad++ < 5) console.log('translation: ' + x); return 0 }
  },
  js_fused: () => +(process.env.FUSED ?? 0),
}, { get: (t, k) => t[k] ?? (() => 0) })
let js = 0
ex = (await WebAssembly.instantiate(readFileSync(file), { env })).instance.exports
const part = 2000, t = Date.now(); let wrong = 0
for (let k = 0; k * part < +rounds; k++) {
  try { wrong += ex.arm_test(+seed + k, Math.min(part, +rounds - k * part), +kind | +(process.env.FROM ?? 0) << 16) } catch (x) { console.log(String(x)); wrong += 100 }
  const len = ex.alloc(4), p = ex.arm_said(len), n = new Uint32Array(ex.memory.buffer, len, 1)[0], s = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, p, n))
  if (k === 0 || /round|did not/.test(s)) console.log(s.split('\n').filter(l => k === 0 && process.env.KINDS || /round|^  |did not/.test(l)).slice(0, +(process.env.SHOW ?? 12) * 2).join('\n'))
  if (wrong > 50) break
}
console.log(`${wrong} of ${rounds} programs differ, ${bad} units refused, ${Date.now() - t} ms`)
process.exit(wrong || bad ? 1 : 0)
