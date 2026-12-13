'use strict';

const assert = require('assert');
const { obfuscate, tokenize, parse } = require('../src/obfuscator_engine.js');

const tests = [
  {
    name: 'Custom Turkish varPrefix ("yazı"), MBA numbers, Superoperators & Watermark',
    code: 'local function getVal() return 42 end; print(getVal())',
    opts: { varPrefix: 'yazı', identStyle: 'random', varLength: 8, mbaNumbers: true, superoperators: true, antiSpy: true, watermark: 'V7 Fortress' }
  },
  {
    name: 'Full Luau strict types, generics, casts, unions, intersections, escapes & compound ops',
    code: `
      --!strict
      --!native
      type Vec2 = { x: number, y: number }
      type Named = { tag: string }
      type TaggedVec2 = Vec2 & Named
      type Status = "ok" | "warn"
      type Box<T> = { value: T }
      local raw: any = { x = 10, y = 20, tag = "origin" }
      local pt: TaggedVec2 = raw :: TaggedVec2
      local status: Status = if pt.x > 0 then "ok" else "warn"
      local box: Box<number> = { value = 99 }
      local hexVal: number = 0xFF_00
      local binVal: number = 0b1010_0101
      local floorDiv: number = 7 // 2
      local msg: string = \`status={status}, floor={floorDiv}, esc=\u{2728}\x41\`
      local total: number = 0
      for i = 1, 5 do
        if i == 3 then continue end
        total += i
      end
      total //= 2
      local s = "a"
      s ..= "b"
      print(msg, box.value, hexVal, binVal, total, s)
    `,
    opts: { varPrefix: 'kanka', identStyle: 'hex', antiHook: true, antiDump: true, antiSpy: true, mbaNumbers: true, superoperators: true }
  },
  {
    name: 'Closures, recursion, metatables, coroutines, buffer & Roblox API',
    code: `
      local function fib(n: number): number
        if n <= 1 then return n end
        return fib(n - 1) + fib(n - 2)
      end
      local function sumAll(base: number): (...number) -> number
        return function(...: number): number
          local acc = base
          for _, n in { ... } do acc += n end
          return acc
        end
      end
      local mt: any = {}
      mt.__index = mt
      mt.__call = function(self: any, x: number) return self.v + x end
      local obj = setmetatable({ v = 10 }, mt)
      print(fib(7), sumAll(5)(1, 2, 3), obj(5))
    `,
    opts: { identStyle: 'underscore', decoyPrototypes: 4, fakeOpcodeCount: 32, tamperMessage: 'yakalandin' }
  },
  {
    name: 'Luraph v15 Macros (LPH_OBFUSCATED dead-branch, LPH_ENCSTR, LPH_ENCNUM, LPH_OPAQUE, LPH_LINE, LPH_JIT) + OPAL profile',
    code: `
      if not LPH_OBFUSCATED then
        LPH_ENCSTR = function(s) return s end
        LPH_ENCNUM = function(n) return n end
        LPH_OPAQUE = function(b) return b end
        LPH_JIT = function(f) return f end
        error("DEAD_BRANCH_SHOULD_BE_ELIMINATED")
      end
      local secret = LPH_ENCSTR("Kadre_Luraph_OK")
      local num = LPH_ENCNUM(1337)
      local flt = LPH_ENCNUM(3.5)
      local okTrue = LPH_OPAQUE(true)
      local okFalse = LPH_OPAQUE(false)
      local ln = LPH_LINE
      local fastFn = LPH_JIT(function(x) return x * 2 end)
      assert(secret == "Kadre_Luraph_OK", "LPH_ENCSTR failed")
      assert(num == 1337, "LPH_ENCNUM int failed")
      assert(math.abs(flt - 3.5) < 1e-6, "LPH_ENCNUM float failed")
      assert(okTrue == true, "LPH_OPAQUE(true) failed")
      assert(okFalse == false, "LPH_OPAQUE(false) failed")
      assert(type(ln) == "number" and ln > 0, "LPH_LINE failed")
      assert(fastFn(21) == 42, "LPH_JIT failed")
      print("LURAPH_MACROS_PASS:" .. secret .. ":" .. tostring(num))
    `,
    opts: { vmProfile: 'opal', enableMacros: true, seed: 424242 }
  },
  {
    name: 'Luraph ONYX Maximum Hardening Profile + AEGIS_* aliases',
    code: `
      local s = AEGIS_ENCSTR("OnyxShield")
      local n = AEGIS_ENCNUM(2026)
      assert(s == "OnyxShield" and n == 2026 and AEGIS_OPAQUE(true) and not AEGIS_OPAQUE(false))
      print("ONYX_PROFILE_PASS:" .. s .. ":" .. tostring(n))
    `,
    opts: { vmProfile: 'onyx', enableMacros: true, seed: 987654 }
  },
  {
    name: 'Runtime-Keyed Function Encryption (AEGIS_ENCFUNC/LPH_ENCFUNC) + LZ77 Compression + Per-Function Multi-ISA',
    code: `
      local function makeVault(k)
        return AEGIS_ENCFUNC(function(x)
          local secret = "AEGIS_VAULT_SECRET"
          return secret .. ":" .. tostring(x + 1337)
        end, "COMPILE_ONLY_SECRET_KEY", k)
      end
      local fn = makeVault("COMPILE_ONLY_SECRET_KEY")
      local fn2 = LPH_ENCFUNC(function(y) return "LPH:" .. tostring(y * 3) end, "LPH_KEY", "LPH_KEY")
      print(fn(10), fn2(7))
    `,
    opts: { vmProfile: 'onyx', enableMacros: true, vmCompression: true, multiIsa: true, seed: 20261215 }
  },
];

let passed = 0;
for (const t of tests) {
  const tokens = tokenize(t.code);
  const ast = parse(tokens);
  assert(ast && ast.type === 'Chunk', `${t.name}: AST root invalid`);

  const obf1 = obfuscate(t.code, Object.assign({ seed: 20261211, doubleVmify: false }, t.opts));
  assert(typeof obf1 === 'string' && obf1.length > 200, `${t.name}: VM1 output invalid`);
  assert(!obf1.includes(t.opts.tamperMessage || 'hell nah'), `${t.name}: anti-tamper string leaked`);

  if (t.opts.varPrefix === 'yazı') {
    assert(obf1.includes('yazi_'), `${t.name}: expected yazi_ prefix`);
  }
  if (t.opts.watermark) {
    assert(obf1.startsWith('--[[ V7 Fortress ]]'), `${t.name}: expected watermark`);
  }
  if (t.code.includes('COMPILE_ONLY_SECRET_KEY')) {
    assert(!obf1.includes('COMPILE_ONLY_SECRET_KEY'), `${t.name}: compile key leaked in VM1`);
    assert(!obf1.includes('AEGIS_VAULT_SECRET'), `${t.name}: encrypted function string leaked in VM1`);
  }

  const obf2 = obfuscate(t.code, Object.assign({ seed: 20261211, doubleVmify: true }, t.opts));
  assert(typeof obf2 === 'string' && obf2.length > obf1.length, `${t.name}: VM2 output invalid`);
  assert(!obf2.includes(t.opts.tamperMessage || 'hell nah'), `${t.name}: VM2 anti-tamper string leaked`);

  passed++;
  console.log(`PASS: ${t.name} (VM1=${obf1.length}, VM2=${obf2.length})`);
}

console.log(`\nAll ${passed}/${tests.length} V10 Aegis obfuscator engine tests passed!`);
