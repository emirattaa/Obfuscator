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
  }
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

  const obf2 = obfuscate(t.code, Object.assign({ seed: 20261211, doubleVmify: true }, t.opts));
  assert(typeof obf2 === 'string' && obf2.length > obf1.length, `${t.name}: VM2 output invalid`);
  assert(!obf2.includes(t.opts.tamperMessage || 'hell nah'), `${t.name}: VM2 anti-tamper string leaked`);

  passed++;
  console.log(`PASS: ${t.name} (VM1=${obf1.length}, VM2=${obf2.length})`);
}

console.log(`\nAll ${passed}/${tests.length} V10 Aegis obfuscator engine tests passed!`);
