// Luau Virtualizing Obfuscator Engine (v4 Extreme Fortress VM)
// Lexer -> Parser (Lua 5.1 + Luau) -> Bytecode Compiler -> 3-Round S-Box+Feistel+LCG VM + Active Anti-Tamper ("hell nahhhh")

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LuauObfuscator = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // =========================================================================
  // 1. PRNG & Crypto Helpers
  // =========================================================================
  function createRNG(seed) {
    let s = (seed >>> 0) || 0x9E3779B9;
    return {
      nextU32() {
        s ^= s << 13; s >>>= 0;
        s ^= s >>> 17; s >>>= 0;
        s ^= s << 5; s >>>= 0;
        return s >>> 0;
      },
      nextInt(min, max) {
        return min + (this.nextU32() % (max - min + 1));
      },
      shuffle(arr) {
        const a = arr.slice();
        for (let i = a.length - 1; i > 0; i--) {
          const j = this.nextInt(0, i);
          const t = a[i]; a[i] = a[j]; a[j] = t;
        }
        return a;
      }
    };
  }

  // =========================================================================
  // 2. Luau Lexer
  // =========================================================================
  const KEYWORDS = new Set([
    'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for',
    'function', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat',
    'return', 'then', 'true', 'until', 'while'
  ]);

  function tokenize(src) {
    const tokens = [];
    let i = 0;
    const len = src.length;
    let line = 1;

    function peek(offset = 0) { return src[i + offset] || ''; }
    function isAlpha(c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_'; }
    function isDigit(c) { return c >= '0' && c <= '9'; }
    function isHex(c) { return isDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'); }

    function readLongBracket() {
      let eqs = 0;
      let j = i + 1;
      while (j < len && src[j] === '=') { eqs++; j++; }
      if (j < len && src[j] === '[') {
        i = j + 1;
        if (src[i] === '\r' && src[i + 1] === '\n') { i += 2; line++; }
        else if (src[i] === '\n' || src[i] === '\r') { i++; line++; }
        const close = ']' + '='.repeat(eqs) + ']';
        const start = i;
        while (i < len) {
          if (src.startsWith(close, i)) {
            const content = src.slice(start, i);
            i += close.length;
            return content;
          }
          if (src[i] === '\n') line++;
          i++;
        }
        throw new Error(`Unterminated long string at line ${line}`);
      }
      return null;
    }

    function readQuotedString(quote) {
      i++;
      let out = '';
      while (i < len) {
        const c = src[i];
        if (c === quote) { i++; return out; }
        if (c === '\n' || c === '\r') throw new Error(`Unterminated string at line ${line}`);
        if (c === '\\') {
          i++;
          const esc = src[i];
          if (esc === undefined) throw new Error(`Unterminated escape at line ${line}`);
          if (esc === 'a') { out += '\x07'; i++; }
          else if (esc === 'b') { out += '\b'; i++; }
          else if (esc === 'f') { out += '\f'; i++; }
          else if (esc === 'n') { out += '\n'; i++; }
          else if (esc === 'r') { out += '\r'; i++; }
          else if (esc === 't') { out += '\t'; i++; }
          else if (esc === 'v') { out += '\v'; i++; }
          else if (esc === '\\' || esc === '"' || esc === "'" || esc === '`') { out += esc; i++; }
          else if (esc === '\n') { out += '\n'; line++; i++; }
          else if (esc === '\r') { out += '\n'; line++; i += (src[i + 1] === '\n' ? 2 : 1); }
          else if (esc === 'z') {
            i++;
            while (i < len && /\s/.test(src[i])) { if (src[i] === '\n') line++; i++; }
          } else if (esc === 'x') {
            const hex = src.slice(i + 1, i + 3);
            if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new Error(`Invalid hex escape at line ${line}`);
            out += String.fromCharCode(parseInt(hex, 16));
            i += 3;
          } else if (esc === 'u') {
            if (src[i + 1] === '{') {
              const end = src.indexOf('}', i + 2);
              const cp = parseInt(src.slice(i + 2, end), 16);
              out += String.fromCodePoint(cp);
              i = end + 1;
            } else { out += 'u'; i++; }
          } else if (isDigit(esc)) {
            let digits = esc;
            i++;
            if (isDigit(src[i])) { digits += src[i++]; }
            if (isDigit(src[i])) { digits += src[i++]; }
            out += String.fromCharCode(parseInt(digits, 10) & 0xFF);
          } else {
            out += esc; i++;
          }
        } else {
          out += c;
          i++;
        }
      }
      throw new Error(`Unterminated string at line ${line}`);
    }

    function readInterpolatedString() {
      i++;
      const parts = [];
      let buf = '';
      while (i < len) {
        const c = src[i];
        if (c === '`') {
          i++;
          parts.push({ type: 'str', value: buf });
          return { type: 'INTERP', parts, line };
        }
        if (c === '\\') {
          i++;
          const esc = src[i];
          if (esc === 'a') { buf += '\x07'; i++; }
          else if (esc === 'b') { buf += '\b'; i++; }
          else if (esc === 'f') { buf += '\f'; i++; }
          else if (esc === 'n') { buf += '\n'; i++; }
          else if (esc === 'r') { buf += '\r'; i++; }
          else if (esc === 't') { buf += '\t'; i++; }
          else if (esc === 'v') { buf += '\v'; i++; }
          else if (esc === '{' || esc === '}' || esc === '`' || esc === '\\' || esc === '"' || esc === "'") { buf += esc; i++; }
          else if (esc === 'x') {
            const hex = src.slice(i + 1, i + 3);
            if (/^[0-9a-fA-F]{2}$/.test(hex)) { buf += String.fromCharCode(parseInt(hex, 16)); i += 3; }
            else { buf += 'x'; i++; }
          } else if (esc === 'u' && src[i + 1] === '{') {
            const end = src.indexOf('}', i + 2);
            if (end !== -1) {
              buf += String.fromCodePoint(parseInt(src.slice(i + 2, end), 16));
              i = end + 1;
            } else { buf += 'u'; i++; }
          } else if (isDigit(esc)) {
            let digits = esc; i++;
            if (isDigit(src[i])) digits += src[i++];
            if (isDigit(src[i])) digits += src[i++];
            buf += String.fromCharCode(parseInt(digits, 10) & 0xFF);
          } else { buf += esc || ''; i++; }
        } else if (c === '{') {
          parts.push({ type: 'str', value: buf });
          buf = '';
          i++;
          let depth = 1;
          const exprStart = i;
          while (i < len && depth > 0) {
            if (src[i] === '{') depth++;
            else if (src[i] === '}') depth--;
            else if (src[i] === '"' || src[i] === "'") {
              const q = src[i]; i++;
              while (i < len && src[i] !== q) { if (src[i] === '\\') i++; i++; }
            }
            if (depth > 0) i++;
          }
          const exprSrc = src.slice(exprStart, i);
          i++;
          parts.push({ type: 'expr', tokens: tokenize(exprSrc) });
        } else {
          if (c === '\n') line++;
          buf += c;
          i++;
        }
      }
      throw new Error(`Unterminated interpolated string at line ${line}`);
    }

    while (i < len) {
      const c = src[i];
      if (c === ' ' || c === '\t' || c === '\v' || c === '\f' || c === '\r') { i++; continue; }
      if (c === '\n') { line++; i++; continue; }

      if (c === '-' && peek(1) === '-') {
        i += 2;
        if (src[i] === '[') {
          const longComment = readLongBracket();
          if (longComment !== null) continue;
        }
        while (i < len && src[i] !== '\n') i++;
        continue;
      }

      if (c === '[' && (peek(1) === '[' || peek(1) === '=')) {
        const saved = i;
        const ls = readLongBracket();
        if (ls !== null) {
          tokens.push({ type: 'STRING', value: ls, line });
          continue;
        }
        i = saved;
      }

      if (c === '"' || c === "'") {
        tokens.push({ type: 'STRING', value: readQuotedString(c), line });
        continue;
      }

      if (c === '`') {
        tokens.push(readInterpolatedString());
        continue;
      }

      if (isDigit(c) || (c === '.' && isDigit(peek(1)))) {
        let numStr = '';
        if (c === '0' && (peek(1) === 'x' || peek(1) === 'X')) {
          numStr += src[i++] + src[i++];
          while (i < len && (isHex(src[i]) || src[i] === '_')) {
            if (src[i] !== '_') numStr += src[i];
            i++;
          }
          tokens.push({ type: 'NUMBER', value: parseInt(numStr, 16), line });
          continue;
        }
        if (c === '0' && (peek(1) === 'b' || peek(1) === 'B')) {
          i += 2;
          let binStr = '';
          while (i < len && (src[i] === '0' || src[i] === '1' || src[i] === '_')) {
            if (src[i] !== '_') binStr += src[i];
            i++;
          }
          tokens.push({ type: 'NUMBER', value: parseInt(binStr, 2), line });
          continue;
        }
        while (i < len && (isDigit(src[i]) || src[i] === '_')) {
          if (src[i] !== '_') numStr += src[i];
          i++;
        }
        if (src[i] === '.' && src[i + 1] !== '.') {
          numStr += src[i++];
          while (i < len && (isDigit(src[i]) || src[i] === '_')) {
            if (src[i] !== '_') numStr += src[i];
            i++;
          }
        }
        if (src[i] === 'e' || src[i] === 'E') {
          numStr += src[i++];
          if (src[i] === '+' || src[i] === '-') numStr += src[i++];
          while (i < len && (isDigit(src[i]) || src[i] === '_')) {
            if (src[i] !== '_') numStr += src[i];
            i++;
          }
        }
        tokens.push({ type: 'NUMBER', value: parseFloat(numStr), line });
        continue;
      }

      if (isAlpha(c)) {
        let id = '';
        while (i < len && (isAlpha(src[i]) || isDigit(src[i]))) id += src[i++];
        if (KEYWORDS.has(id)) {
          tokens.push({ type: 'KW', value: id, line });
        } else {
          tokens.push({ type: 'IDENT', value: id, line });
        }
        continue;
      }

      const two = src.slice(i, i + 2);
      const three = src.slice(i, i + 3);
      if (three === '...' || three === '..=' || three === '//=') {
        tokens.push({ type: 'SYM', value: three, line });
        i += 3; continue;
      }
      if (['==', '~=', '<=', '>=', '..', '//', '::', '->', '+=', '-=', '*=', '/=', '%=' , '^='].includes(two)) {
        tokens.push({ type: 'SYM', value: two, line });
        i += 2; continue;
      }

      tokens.push({ type: 'SYM', value: c, line });
      i++;
    }
    tokens.push({ type: 'EOF', value: '', line });
    return tokens;
  }

  // =========================================================================
  // 3. Luau Parser
  // =========================================================================
  function parse(tokens) {
    let pos = 0;
    function cur() { return tokens[pos] || { type: 'EOF', value: '', line: 0 }; }
    function peek(n = 1) { return tokens[pos + n] || { type: 'EOF', value: '', line: 0 }; }
    function match(type, val) {
      const t = cur();
      if (t.type === type && (val === undefined || t.value === val)) { pos++; return t; }
      return null;
    }
    function check(type, val) {
      const t = cur();
      return t.type === type && (val === undefined || t.value === val);
    }
    function expect(type, val) {
      const t = match(type, val);
      if (!t) throw new Error(`Expected ${val || type}, got '${cur().value}' (${cur().type}) at line ${cur().line}`);
      return t;
    }

    function skipTypeAnnotation() {
      let angle = 0, paren = 0, brace = 0, bracket = 0;
      while (cur().type !== 'EOF') {
        const v = cur().value;
        const ty = cur().type;
        if (v === '<') angle++;
        else if (v === '>') { if (angle > 0) angle--; else break; }
        else if (v === '(') paren++;
        else if (v === ')') { if (paren > 0) paren--; else break; }
        else if (v === '{') brace++;
        else if (v === '}') { if (brace > 0) brace--; else break; }
        else if (v === '[') bracket++;
        else if (v === ']') { if (bracket > 0) bracket--; else break; }
        else if (angle === 0 && paren === 0 && brace === 0 && bracket === 0) {
          if (v === ',' || v === '=' || v === ';' || v === 'in' || v === 'do' || v === 'then' || v === 'end' || v === 'else' || v === 'elseif' || v === 'until') {
            break;
          }
          const prev = tokens[pos - 1];
          const isConnector = prev && (prev.value === '=' || prev.value === ':' || prev.value === '->' || prev.value === '|' || prev.value === '&' || prev.value === '.' || prev.value === '::' || prev.value === '...');
          if (!isConnector && ty === 'KW') break;
          if (!isConnector && (ty === 'IDENT' || ty === 'KW') && v !== '|' && v !== '&' && v !== '->' && v !== '.' && v !== '::' && v !== '?') {
            break;
          }
        }
        pos++;
      }
    }

    function skipGenericParams() {
      if (check('SYM', '<')) {
        let d = 0;
        do {
          if (cur().value === '<') d++;
          else if (cur().value === '>') d--;
          pos++;
        } while (d > 0 && cur().type !== 'EOF');
      }
    }

    function parseChunk() {
      const body = parseBlock(['EOF']);
      return { type: 'Chunk', body };
    }

    function parseBlock(stopWords) {
      const stmts = [];
      while (cur().type !== 'EOF') {
        if (cur().type === 'KW' && stopWords.includes(cur().value)) break;
        if (match('SYM', ';')) continue;
        const s = parseStatement();
        if (s) stmts.push(s);
        if (s && (s.type === 'ReturnStmt' || s.type === 'BreakStmt' || s.type === 'ContinueStmt')) {
          match('SYM', ';');
          break;
        }
      }
      return stmts;
    }

    function parseStatement() {
      while (check('SYM', '@') && peek().type === 'IDENT') {
        pos += 2;
      }
      const t = cur();
      if (t.type === 'IDENT' && t.value === 'export' && peek().type === 'IDENT' && peek().value === 'type') {
        pos += 2;
        skipTypeDeclaration();
        return null;
      }
      if (t.type === 'IDENT' && t.value === 'type' && peek().type === 'IDENT') {
        pos += 1;
        skipTypeDeclaration();
        return null;
      }
      if (t.type === 'IDENT' && t.value === 'continue') {
        const nv = peek().value;
        if (!['=', '(', '.', ':', '[', '+=', '-=', '*=', '/=', '%=', '^=', '..=', '//='].includes(nv)) {
          pos++;
          return { type: 'ContinueStmt', line: t.line };
        }
      }

      if (match('KW', 'local')) {
        if (match('KW', 'function')) {
          const name = expect('IDENT').value;
          skipGenericParams();
          const func = parseFuncBody(false);
          return { type: 'LocalFuncStmt', name, func, line: t.line };
        }
        const names = [];
        do {
          const n = expect('IDENT').value;
          if (match('SYM', ':')) skipTypeAnnotation();
          names.push(n);
        } while (match('SYM', ','));
        let init = [];
        if (match('SYM', '=')) init = parseExprList();
        return { type: 'LocalStmt', names, init, line: t.line };
      }

      if (match('KW', 'function')) {
        const base = { type: 'Ident', name: expect('IDENT').value };
        let target = base;
        let isMethod = false;
        while (match('SYM', '.')) {
          target = { type: 'MemberExpr', object: target, prop: expect('IDENT').value };
        }
        if (match('SYM', ':')) {
          target = { type: 'MemberExpr', object: target, prop: expect('IDENT').value };
          isMethod = true;
        }
        skipGenericParams();
        const func = parseFuncBody(isMethod);
        return { type: 'AssignStmt', targets: [target], values: [func], line: t.line };
      }

      if (match('KW', 'do')) {
        const body = parseBlock(['end']);
        expect('KW', 'end');
        return { type: 'DoStmt', body, line: t.line };
      }

      if (match('KW', 'while')) {
        const cond = parseExpr();
        expect('KW', 'do');
        const body = parseBlock(['end']);
        expect('KW', 'end');
        return { type: 'WhileStmt', cond, body, line: t.line };
      }

      if (match('KW', 'repeat')) {
        const body = parseBlock(['until']);
        expect('KW', 'until');
        const cond = parseExpr();
        return { type: 'RepeatStmt', body, cond, line: t.line };
      }

      if (match('KW', 'if')) {
        const clauses = [];
        const cond = parseExpr();
        expect('KW', 'then');
        clauses.push({ cond, body: parseBlock(['elseif', 'else', 'end']) });
        while (match('KW', 'elseif')) {
          const c = parseExpr();
          expect('KW', 'then');
          clauses.push({ cond: c, body: parseBlock(['elseif', 'else', 'end']) });
        }
        let elseBody = null;
        if (match('KW', 'else')) {
          elseBody = parseBlock(['end']);
        }
        expect('KW', 'end');
        return { type: 'IfStmt', clauses, elseBody, line: t.line };
      }

      if (match('KW', 'for')) {
        const first = expect('IDENT').value;
        if (match('SYM', ':')) skipTypeAnnotation();
        if (match('SYM', '=')) {
          const start = parseExpr();
          expect('SYM', ',');
          const limit = parseExpr();
          const step = match('SYM', ',') ? parseExpr() : { type: 'Number', value: 1 };
          expect('KW', 'do');
          const body = parseBlock(['end']);
          expect('KW', 'end');
          return { type: 'NumericForStmt', varName: first, start, limit, step, body, line: t.line };
        } else {
          const vars = [first];
          while (match('SYM', ',')) {
            const v = expect('IDENT').value;
            if (match('SYM', ':')) skipTypeAnnotation();
            vars.push(v);
          }
          expect('KW', 'in');
          const iters = parseExprList();
          expect('KW', 'do');
          const body = parseBlock(['end']);
          expect('KW', 'end');
          return { type: 'GenericForStmt', vars, iters, body, line: t.line };
        }
      }

      if (match('KW', 'return')) {
        let values = [];
        if (!check('EOF') && !check('SYM', ';') && !(cur().type === 'KW' && ['end', 'else', 'elseif', 'until'].includes(cur().value))) {
          values = parseExprList();
        }
        return { type: 'ReturnStmt', values, line: t.line };
      }

      if (match('KW', 'break')) {
        return { type: 'BreakStmt', line: t.line };
      }

      const expr = parsePrimaryExpr();
      const compoundOps = {
        '+=': '+', '-=': '-', '*=': '*', '/=': '/',
        '//=': '//', '%=': '%', '^=': '^', '..=': '..'
      };
      if (cur().type === 'SYM' && compoundOps[cur().value]) {
        const op = compoundOps[cur().value];
        pos++;
        const rhs = parseExpr();
        return { type: 'CompoundAssignStmt', target: expr, op, value: rhs, line: t.line };
      }
      if (check('SYM', '=') || check('SYM', ',')) {
        const targets = [expr];
        while (match('SYM', ',')) targets.push(parsePrimaryExpr());
        expect('SYM', '=');
        const values = parseExprList();
        return { type: 'AssignStmt', targets, values, line: t.line };
      }
      if (expr.type !== 'CallExpr' && expr.type !== 'MethodCallExpr') {
        throw new Error(`Unexpected expression statement at line ${t.line}`);
      }
      return { type: 'ExprStmt', expr, line: t.line };
    }

    function skipTypeDeclaration() {
      expect('IDENT');
      skipGenericParams();
      expect('SYM', '=');
      skipTypeAnnotation();
    }

    function parseFuncBody(isMethod) {
      expect('SYM', '(');
      const params = [];
      let isVararg = false;
      if (isMethod) params.push('self');
      if (!check('SYM', ')')) {
        do {
          if (match('SYM', '...')) {
            isVararg = true;
            if (match('SYM', ':')) skipTypeAnnotation();
            break;
          }
          const p = expect('IDENT').value;
          if (match('SYM', ':')) skipTypeAnnotation();
          params.push(p);
        } while (match('SYM', ','));
      }
      expect('SYM', ')');
      if (match('SYM', ':')) skipTypeAnnotation();
      const body = parseBlock(['end']);
      expect('KW', 'end');
      return { type: 'FunctionExpr', params, isVararg, body };
    }

    function parseExprList() {
      const list = [parseExpr()];
      while (match('SYM', ',')) list.push(parseExpr());
      return list;
    }

    const BIN_PREC = {
      'or': [1, 1],
      'and': [2, 2],
      '<': [3, 3], '>': [3, 3], '<=': [3, 3], '>=': [3, 3], '~=': [3, 3], '==': [3, 3],
      '..': [4, 3],
      '+': [5, 5], '-': [5, 5],
      '*': [6, 6], '/': [6, 6], '//': [6, 6], '%': [6, 6],
      '^': [8, 7]
    };

    function parseExpr(minPrec = 0) {
      let left = parseUnary();
      while (true) {
        if (match('SYM', '::')) {
          skipTypeAnnotation();
          continue;
        }
        const op = cur().value;
        const p = BIN_PREC[op];
        if (!p || p[0] < minPrec) break;
        pos++;
        const right = parseExpr(p[1] + 1);
        left = { type: 'BinExpr', op, left, right };
      }
      return left;
    }

    function parseUnary() {
      if (match('KW', 'not')) return { type: 'UnaryExpr', op: 'not', arg: parseUnary() };
      if (match('SYM', '-')) return { type: 'UnaryExpr', op: '-', arg: parseUnary() };
      if (match('SYM', '#')) return { type: 'UnaryExpr', op: '#', arg: parseUnary() };
      return parsePrimaryExpr();
    }

    function parsePrimaryExpr() {
      let expr = parseAtom();
      while (true) {
        if (match('SYM', '.')) {
          expr = { type: 'MemberExpr', object: expr, prop: expect('IDENT').value };
        } else if (match('SYM', '[')) {
          const index = parseExpr();
          expect('SYM', ']');
          expr = { type: 'IndexExpr', object: expr, index };
        } else if (match('SYM', ':')) {
          const method = expect('IDENT').value;
          const args = parseCallArgs();
          expr = { type: 'MethodCallExpr', object: expr, method, args };
        } else if (check('SYM', '(') || check('SYM', '{') || check('STRING')) {
          const args = parseCallArgs();
          expr = { type: 'CallExpr', callee: expr, args };
        } else {
          break;
        }
      }
      return expr;
    }

    function parseCallArgs() {
      if (match('SYM', '(')) {
        const args = check('SYM', ')') ? [] : parseExprList();
        expect('SYM', ')');
        return args;
      }
      if (check('SYM', '{')) return [parseTableExpr()];
      if (check('STRING')) return [{ type: 'String', value: match('STRING').value }];
      throw new Error(`Expected call arguments at line ${cur().line}`);
    }

    function parseAtom() {
      const t = cur();
      if (match('KW', 'nil')) return { type: 'Nil' };
      if (match('KW', 'true')) return { type: 'Bool', value: true };
      if (match('KW', 'false')) return { type: 'Bool', value: false };
      if (match('NUMBER')) return { type: 'Number', value: t.value };
      if (match('STRING')) return { type: 'String', value: t.value };
      if (match('INTERP')) {
        const parts = t.parts;
        if (parts.length === 0) return { type: 'String', value: '' };
        let acc = null;
        for (const p of parts) {
          let node;
          if (p.type === 'str') {
            if (p.value === '' && parts.length > 1) continue;
            node = { type: 'String', value: p.value };
          } else {
            node = {
              type: 'CallExpr',
              callee: { type: 'Ident', name: 'tostring' },
              args: [parseSingleExprTokens(p.tokens)]
            };
          }
          acc = acc ? { type: 'BinExpr', op: '..', left: acc, right: node } : node;
        }
        return acc || { type: 'String', value: '' };
      }
      if (match('SYM', '...')) return { type: 'Vararg' };
      if (match('KW', 'function')) {
        skipGenericParams();
        return parseFuncBody(false);
      }
      if (match('KW', 'if')) {
        const cond = parseExpr();
        expect('KW', 'then');
        const thenExpr = parseExpr();
        const elseifs = [];
        while (match('KW', 'elseif')) {
          const c = parseExpr();
          expect('KW', 'then');
          const e = parseExpr();
          elseifs.push({ cond: c, expr: e });
        }
        expect('KW', 'else');
        const elseExpr = parseExpr();
        return { type: 'IfExpr', cond, thenExpr, elseifs, elseExpr };
      }
      if (check('SYM', '{')) return parseTableExpr();
      if (match('SYM', '(')) {
        const e = parseExpr();
        expect('SYM', ')');
        return { type: 'ParenExpr', expr: e };
      }
      if (match('IDENT')) return { type: 'Ident', name: t.value };
      throw new Error(`Unexpected token '${t.value}' (${t.type}) at line ${t.line}`);
    }

    function parseTableExpr() {
      expect('SYM', '{');
      const fields = [];
      while (!check('SYM', '}')) {
        if (match('SYM', '[')) {
          const key = parseExpr();
          expect('SYM', ']');
          expect('SYM', '=');
          const val = parseExpr();
          fields.push({ kind: 'index', key, val });
        } else if (check('IDENT') && peek().value === '=') {
          const key = { type: 'String', value: match('IDENT').value };
          expect('SYM', '=');
          const val = parseExpr();
          fields.push({ kind: 'index', key, val });
        } else {
          fields.push({ kind: 'array', val: parseExpr() });
        }
        if (!match('SYM', ',') && !match('SYM', ';')) break;
      }
      expect('SYM', '}');
      return { type: 'TableExpr', fields };
    }

    return parseChunk();
  }

  function parseSingleExprTokens(tokens) {
    const wrapped = [{ type: 'KW', value: 'return', line: 1 }, ...tokens];
    const chunk = parse(wrapped);
    return chunk.body[0].values[0];
  }

  // =========================================================================
  // 4. Bytecode Compiler
  // =========================================================================
  const REAL_OPS = [
    'LOADK', 'LOADK_1', 'LOADK_2', 'LOADNIL', 'LOADBOOL', 'MOVE', 'MOVE_1',
    'GETGLOBAL', 'GETGLOBAL_1', 'SETGLOBAL', 'GETUPVAL', 'SETUPVAL', 'CLOSE',
    'NEWTABLE', 'GETTABLE', 'GETTABLE_1', 'SETTABLE', 'SETTABLE_1', 'SETLIST', 'SELF',
    'ADD', 'ADD_1', 'SUB', 'SUB_1', 'MUL', 'DIV', 'IDIV', 'MOD', 'POW', 'CONCAT',
    'UNM', 'NOT', 'LEN',
    'JMP', 'JMP_1', 'EQ', 'LT', 'LE', 'TEST',
    'CALL', 'CALL_1', 'CALL_2', 'CALL_3', 'RETURN', 'RETURN_1', 'CLOSURE', 'VARARG',
    'FORPREP', 'FORLOOP', 'TFORLOOP',
    'SUPER_GETG_LOADK', 'SUPER_LOADK_RET', 'SUPER_LOADK_SETG',
    'SUPER_EQ_JMP', 'SUPER_LT_JMP', 'SUPER_LE_JMP', 'SUPER_TEST_JMP',
    'SUPER_LOADK_ADD', 'SUPER_LOADK_SUB', 'SUPER_LOADK_CALL',
    'SUPER_MOVE_CALL', 'SUPER_MOVE_RET', 'SUPER_NEWT_SETG'
  ];

  const FAKE_OPS = Array.from({ length: 40 }, (_, i) => 'FAKE' + i);

  function compileChunk(ast, rng, opts) {
    function compileProto(params, isVararg, body) {
      const proto = {
        params: params.length,
        isVararg: isVararg ? 1 : 0,
        maxStack: 2,
        consts: [],
        constMap: new Map(),
        code: [],
        protos: [],
        upvals: []
      };

      const scopes = [new Map()];
      let regTop = 0;
      const loopStack = [];

      function allocReg(n = 1) {
        const r = regTop;
        regTop += n;
        if (regTop > proto.maxStack) proto.maxStack = regTop;
        return r;
      }

      function freeTo(r) {
        regTop = r;
      }

      function addConst(val) {
        const key = (typeof val) + ':' + String(val);
        if (proto.constMap.has(key)) return proto.constMap.get(key);
        if (opts && opts.junkInjection && rng && rng.nextInt(0, 2) === 0) {
          const decoys = [
            '_G', 'getfenv', 'setfenv', 'debug', 'traceback', 'xpcall',
            'loadstring', 'HttpService', 'ReplicatedStorage', '__index',
            '__newindex', 'Workspace', 'Players', 'RunService', 'Heartbeat'
          ];
          proto.consts.push(decoys[rng.nextInt(0, decoys.length - 1)] + '_' + rng.nextInt(10, 999));
        }
        const idx = proto.consts.length;
        proto.consts.push(val);
        proto.constMap.set(key, idx);
        return idx;
      }

      function emit(op, a = 0, b = 0, c = 0) {
        proto.code.push({ op, a, b, c });
        return proto.code.length - 1;
      }

      function patchJmp(pc, target) {
        proto.code[pc].b = target - (pc + 1);
      }

      function resolveLocal(name) {
        for (let i = scopes.length - 1; i >= 0; i--) {
          if (scopes[i].has(name)) return scopes[i].get(name);
        }
        return -1;
      }

      for (const p of params) {
        const r = allocReg();
        scopes[0].set(p, r);
      }

      const parentCtx = compileProto.parentCtx;
      const ctx = { proto, resolveLocal };

      function getOrAddUpval(name, pCtx) {
        for (let i = 0; i < proto.upvals.length; i++) {
          if (proto.upvals[i].name === name) return i;
        }
        if (!pCtx) return -1;
        const localReg = pCtx.resolveLocal(name);
        if (localReg !== -1) {
          const idx = proto.upvals.length;
          proto.upvals.push({ isLocal: 1, index: localReg, name });
          return idx;
        }
        const parentUp = pCtx.getOrAddUpval(name);
        if (parentUp !== -1) {
          const idx = proto.upvals.length;
          proto.upvals.push({ isLocal: 0, index: parentUp, name });
          return idx;
        }
        return -1;
      }
      ctx.getOrAddUpval = (name) => getOrAddUpval(name, parentCtx);

      function isMultiReturn(expr) {
        return expr && (expr.type === 'CallExpr' || expr.type === 'MethodCallExpr' || expr.type === 'Vararg');
      }

      function compileExpr(node, targetReg, wantMulti = false) {
        const r = targetReg !== undefined ? targetReg : allocReg();
        switch (node.type) {
          case 'Nil':
            emit('LOADNIL', r, r, 0);
            return { reg: r, multi: false };
          case 'Bool':
            emit('LOADBOOL', r, node.value ? 1 : 0, 0);
            return { reg: r, multi: false };
          case 'Number':
          case 'String': {
            const k = addConst(node.value);
            emit('LOADK', r, k, 0);
            return { reg: r, multi: false };
          }
          case 'ParenExpr':
            return compileExpr(node.expr, r, false);
          case 'Vararg':
            emit('VARARG', r, wantMulti ? 0 : 2, 0);
            return { reg: r, multi: wantMulti };
          case 'Ident': {
            const loc = resolveLocal(node.name);
            if (loc !== -1) {
              if (loc !== r) emit('MOVE', r, loc, 0);
            } else {
              const up = ctx.getOrAddUpval(node.name);
              if (up !== -1) {
                emit('GETUPVAL', r, up, 0);
              } else {
                const k = addConst(node.name);
                emit('GETGLOBAL', r, k, 0);
              }
            }
            return { reg: r, multi: false };
          }
          case 'MemberExpr': {
            const objReg = allocReg();
            compileExpr(node.object, objReg, false);
            const kReg = allocReg();
            emit('LOADK', kReg, addConst(node.prop), 0);
            emit('GETTABLE', r, objReg, kReg);
            freeTo(Math.max(r + 1, objReg));
            return { reg: r, multi: false };
          }
          case 'IndexExpr': {
            const objReg = allocReg();
            compileExpr(node.object, objReg, false);
            const keyReg = allocReg();
            compileExpr(node.index, keyReg, false);
            emit('GETTABLE', r, objReg, keyReg);
            freeTo(Math.max(r + 1, objReg));
            return { reg: r, multi: false };
          }
          case 'UnaryExpr': {
            const argReg = allocReg();
            compileExpr(node.arg, argReg, false);
            const op = node.op === '-' ? 'UNM' : (node.op === 'not' ? 'NOT' : 'LEN');
            emit(op, r, argReg, 0);
            freeTo(Math.max(r + 1, argReg));
            return { reg: r, multi: false };
          }
          case 'BinExpr': {
            if (node.op === 'and' || node.op === 'or') {
              compileExpr(node.left, r, false);
              emit('TEST', r, 0, node.op === 'and' ? 0 : 1);
              const jmp = emit('JMP', 0, 0, 0);
              compileExpr(node.right, r, false);
              patchJmp(jmp, proto.code.length);
              return { reg: r, multi: false };
            }
            if (node.op === '..') {
              const r1 = allocReg();
              compileExpr(node.left, r1, false);
              const r2 = allocReg();
              compileExpr(node.right, r2, false);
              emit('CONCAT', r, r1, r2);
              freeTo(Math.max(r + 1, r1));
              return { reg: r, multi: false };
            }
            const r1 = allocReg();
            compileExpr(node.left, r1, false);
            const r2 = allocReg();
            compileExpr(node.right, r2, false);
            const arithMap = {
              '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV',
              '//': 'IDIV', '%': 'MOD', '^': 'POW'
            };
            if (arithMap[node.op]) {
              emit(arithMap[node.op], r, r1, r2);
            } else {
              let cmpOp = 'EQ', invert = 0;
              if (node.op === '==') { cmpOp = 'EQ'; invert = 1; }
              else if (node.op === '~=') { cmpOp = 'EQ'; invert = 0; }
              else if (node.op === '<') { cmpOp = 'LT'; invert = 1; }
              else if (node.op === '>=') { cmpOp = 'LT'; invert = 0; }
              else if (node.op === '<=') { cmpOp = 'LE'; invert = 1; }
              else if (node.op === '>') { cmpOp = 'LE'; invert = 0; }
              emit(cmpOp, invert, r1, r2);
              emit('JMP', 0, 1, 0);
              emit('LOADBOOL', r, 0, 1);
              emit('LOADBOOL', r, 1, 0);
            }
            freeTo(Math.max(r + 1, r1));
            return { reg: r, multi: false };
          }
          case 'IfExpr': {
            const cReg = allocReg();
            compileExpr(node.cond, cReg, false);
            emit('TEST', cReg, 0, 0);
            freeTo(cReg);
            const jFalse = emit('JMP', 0, 0, 0);
            compileExpr(node.thenExpr, r, false);
            const jEnds = [emit('JMP', 0, 0, 0)];
            patchJmp(jFalse, proto.code.length);
            for (const ei of node.elseifs) {
              const ecReg = allocReg();
              compileExpr(ei.cond, ecReg, false);
              emit('TEST', ecReg, 0, 0);
              freeTo(ecReg);
              const jf = emit('JMP', 0, 0, 0);
              compileExpr(ei.expr, r, false);
              jEnds.push(emit('JMP', 0, 0, 0));
              patchJmp(jf, proto.code.length);
            }
            compileExpr(node.elseExpr, r, false);
            for (const je of jEnds) patchJmp(je, proto.code.length);
            return { reg: r, multi: false };
          }
          case 'TableExpr': {
            emit('NEWTABLE', r, 0, 0);
            const arrayNodes = [];
            for (const f of node.fields) {
              if (f.kind === 'array') {
                arrayNodes.push(f.val);
              } else {
                const kReg = allocReg();
                compileExpr(f.key, kReg, false);
                const vReg = allocReg();
                compileExpr(f.val, vReg, false);
                emit('SETTABLE', r, kReg, vReg);
                freeTo(kReg);
              }
            }
            if (arrayNodes.length > 0) {
              let offset = 0;
              for (let idx = 0; idx < arrayNodes.length; idx += 32) {
                const chunk = arrayNodes.slice(idx, idx + 32);
                const savedTop = regTop;
                regTop = r + 1;
                for (let j = 0; j < chunk.length; j++) {
                  const isLast = (idx + j === arrayNodes.length - 1);
                  const argR = allocReg();
                  if (isLast && isMultiReturn(chunk[j])) {
                    compileExpr(chunk[j], argR, true);
                    emit('SETLIST', r, 0, offset);
                    offset += chunk.length;
                    regTop = Math.max(savedTop, r + 1);
                    break;
                  } else {
                    compileExpr(chunk[j], argR, false);
                  }
                  if (j === chunk.length - 1) {
                    emit('SETLIST', r, chunk.length, offset);
                    offset += chunk.length;
                    regTop = Math.max(savedTop, r + 1);
                  }
                }
              }
            }
            return { reg: r, multi: false };
          }
          case 'FunctionExpr': {
            const prevParent = compileProto.parentCtx;
            compileProto.parentCtx = ctx;
            const child = compileProto(node.params, node.isVararg, node.body);
            compileProto.parentCtx = prevParent;
            const pIdx = proto.protos.length;
            proto.protos.push(child);
            emit('CLOSURE', r, pIdx, 0);
            return { reg: r, multi: false };
          }
          case 'CallExpr':
          case 'MethodCallExpr': {
            const base = r;
            regTop = base + 1;
            if (node.type === 'MethodCallExpr') {
              const objReg = allocReg();
              compileExpr(node.object, objReg, false);
              const kReg = allocReg();
              emit('LOADK', kReg, addConst(node.method), 0);
              emit('SELF', base, objReg, kReg);
              freeTo(base + 2);
            } else {
              compileExpr(node.callee, base, false);
              regTop = base + 1;
            }
            let lastMulti = false;
            for (let i = 0; i < node.args.length; i++) {
              const argR = allocReg();
              const isLast = (i === node.args.length - 1);
              if (isLast && isMultiReturn(node.args[i])) {
                compileExpr(node.args[i], argR, true);
                lastMulti = true;
              } else {
                compileExpr(node.args[i], argR, false);
              }
            }
            const bArg = lastMulti ? 0 : (regTop - base);
            const cArg = wantMulti ? 0 : 2;
            emit('CALL', base, bArg, cArg);
            freeTo(base + 1);
            return { reg: base, multi: wantMulti };
          }
          default:
            throw new Error(`Unsupported expr node: ${node.type}`);
        }
      }

      function compileAssignTarget(target, valReg) {
        if (target.type === 'Ident') {
          const loc = resolveLocal(target.name);
          if (loc !== -1) {
            if (loc !== valReg) emit('MOVE', loc, valReg, 0);
          } else {
            const up = ctx.getOrAddUpval(target.name);
            if (up !== -1) {
              emit('SETUPVAL', valReg, up, 0);
            } else {
              emit('SETGLOBAL', valReg, addConst(target.name), 0);
            }
          }
        } else if (target.type === 'MemberExpr') {
          const objReg = allocReg();
          compileExpr(target.object, objReg, false);
          const kReg = allocReg();
          emit('LOADK', kReg, addConst(target.prop), 0);
          emit('SETTABLE', objReg, kReg, valReg);
          freeTo(objReg);
        } else if (target.type === 'IndexExpr') {
          const objReg = allocReg();
          compileExpr(target.object, objReg, false);
          const kReg = allocReg();
          compileExpr(target.index, kReg, false);
          emit('SETTABLE', objReg, kReg, valReg);
          freeTo(objReg);
        } else {
          throw new Error(`Invalid assignment target: ${target.type}`);
        }
      }

      function compileBlock(stmts) {
        const savedTop = regTop;
        scopes.push(new Map());
        for (const s of stmts) compileStmt(s);
        scopes.pop();
        if (regTop > savedTop) {
          emit('CLOSE', savedTop, 0, 0);
        }
        regTop = savedTop;
      }

      function compileStmt(s) {
        const savedTop = regTop;
        switch (s.type) {
          case 'DoStmt':
            compileBlock(s.body);
            break;
          case 'LocalFuncStmt': {
            const r = allocReg();
            scopes[scopes.length - 1].set(s.name, r);
            compileExpr(s.func, r, false);
            break;
          }
          case 'LocalStmt': {
            const n = s.names.length;
            const base = regTop;
            for (let i = 0; i < n; i++) allocReg();
            if (s.init.length === 0) {
              emit('LOADNIL', base, base + n - 1, 0);
            } else {
              for (let i = 0; i < s.init.length; i++) {
                const isLast = (i === s.init.length - 1);
                const dest = base + i;
                if (i < n) {
                  if (isLast && i < n - 1 && isMultiReturn(s.init[i])) {
                    compileExpr(s.init[i], dest, true);
                    const lastInstr = proto.code[proto.code.length - 1];
                    if (lastInstr.op === 'CALL') lastInstr.c = (n - i) + 1;
                    else if (lastInstr.op === 'VARARG') lastInstr.b = (n - i) + 1;
                  } else {
                    compileExpr(s.init[i], dest, false);
                  }
                } else {
                  const tmp = allocReg();
                  compileExpr(s.init[i], tmp, false);
                  freeTo(tmp);
                }
              }
              if (s.init.length < n && !isMultiReturn(s.init[s.init.length - 1])) {
                emit('LOADNIL', base + s.init.length, base + n - 1, 0);
              }
            }
            for (let i = 0; i < n; i++) {
              scopes[scopes.length - 1].set(s.names[i], base + i);
            }
            regTop = base + n;
            break;
          }
          case 'AssignStmt': {
            const n = s.targets.length;
            const valBase = regTop;
            for (let i = 0; i < n; i++) allocReg();
            if (s.values.length > 0) {
              for (let i = 0; i < s.values.length; i++) {
                const isLast = (i === s.values.length - 1);
                if (i < n) {
                  if (isLast && i < n - 1 && isMultiReturn(s.values[i])) {
                    compileExpr(s.values[i], valBase + i, true);
                    const lastInstr = proto.code[proto.code.length - 1];
                    if (lastInstr.op === 'CALL') lastInstr.c = (n - i) + 1;
                    else if (lastInstr.op === 'VARARG') lastInstr.b = (n - i) + 1;
                  } else {
                    compileExpr(s.values[i], valBase + i, false);
                  }
                } else {
                  const tmp = allocReg();
                  compileExpr(s.values[i], tmp, false);
                  freeTo(tmp);
                }
              }
              if (s.values.length < n && !isMultiReturn(s.values[s.values.length - 1])) {
                emit('LOADNIL', valBase + s.values.length, valBase + n - 1, 0);
              }
            }
            regTop = valBase + n;
            for (let i = n - 1; i >= 0; i--) {
              compileAssignTarget(s.targets[i], valBase + i);
            }
            freeTo(savedTop);
            break;
          }
          case 'CompoundAssignStmt': {
            const map = { '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '//': 'IDIV', '%': 'MOD', '^': 'POW', '..': 'CONCAT' };
            if (s.target.type === 'MemberExpr' || s.target.type === 'IndexExpr') {
              const objReg = allocReg();
              compileExpr(s.target.object, objReg, false);
              regTop = objReg + 1;
              const kReg = allocReg();
              if (s.target.type === 'MemberExpr') {
                emit('LOADK', kReg, addConst(s.target.prop), 0);
              } else {
                compileExpr(s.target.index, kReg, false);
                regTop = kReg + 1;
              }
              const curValReg = allocReg();
              emit('GETTABLE', curValReg, objReg, kReg);
              const rhsReg = allocReg();
              compileExpr(s.value, rhsReg, false);
              regTop = rhsReg + 1;
              const resReg = allocReg();
              if (s.op === '..') emit('CONCAT', resReg, curValReg, rhsReg);
              else emit(map[s.op], resReg, curValReg, rhsReg);
              emit('SETTABLE', objReg, kReg, resReg);
            } else {
              const curValReg = allocReg();
              compileExpr(s.target, curValReg, false);
              regTop = curValReg + 1;
              const rhsReg = allocReg();
              compileExpr(s.value, rhsReg, false);
              regTop = rhsReg + 1;
              const resReg = allocReg();
              if (s.op === '..') emit('CONCAT', resReg, curValReg, rhsReg);
              else emit(map[s.op], resReg, curValReg, rhsReg);
              compileAssignTarget(s.target, resReg);
            }
            freeTo(savedTop);
            break;
          }
          case 'ExprStmt': {
            const tmp = allocReg();
            compileExpr(s.expr, tmp, false);
            freeTo(savedTop);
            break;
          }
          case 'IfStmt': {
            const exitJmps = [];
            for (const cl of s.clauses) {
              const cReg = allocReg();
              compileExpr(cl.cond, cReg, false);
              emit('TEST', cReg, 0, 0);
              freeTo(savedTop);
              const jFalse = emit('JMP', 0, 0, 0);
              compileBlock(cl.body);
              exitJmps.push(emit('JMP', 0, 0, 0));
              patchJmp(jFalse, proto.code.length);
            }
            if (s.elseBody) compileBlock(s.elseBody);
            for (const j of exitJmps) patchJmp(j, proto.code.length);
            break;
          }
          case 'WhileStmt': {
            const loopStart = proto.code.length;
            const loopInfo = { breakJmps: [], continueTarget: loopStart, continueJmps: [], baseReg: savedTop };
            loopStack.push(loopInfo);
            const cReg = allocReg();
            compileExpr(s.cond, cReg, false);
            emit('TEST', cReg, 0, 0);
            freeTo(savedTop);
            const jExit = emit('JMP', 0, 0, 0);
            compileBlock(s.body);
            emit('JMP', 0, loopStart - (proto.code.length + 1), 0);
            patchJmp(jExit, proto.code.length);
            for (const bj of loopInfo.breakJmps) patchJmp(bj, proto.code.length);
            loopStack.pop();
            break;
          }
          case 'RepeatStmt': {
            const loopStart = proto.code.length;
            const loopInfo = { breakJmps: [], continueTarget: null, continueJmps: [], baseReg: savedTop };
            loopStack.push(loopInfo);
            scopes.push(new Map());
            for (const st of s.body) compileStmt(st);
            const condPc = proto.code.length;
            for (const cj of loopInfo.continueJmps) patchJmp(cj, condPc);
            const cReg = allocReg();
            compileExpr(s.cond, cReg, false);
            emit('TEST', cReg, 0, 0);
            freeTo(cReg);
            emit('JMP', 0, loopStart - (proto.code.length + 1), 0);
            scopes.pop();
            if (regTop > savedTop) emit('CLOSE', savedTop, 0, 0);
            regTop = savedTop;
            for (const bj of loopInfo.breakJmps) patchJmp(bj, proto.code.length);
            loopStack.pop();
            break;
          }
          case 'NumericForStmt': {
            const base = allocReg();
            const lim = allocReg();
            const stp = allocReg();
            const extVar = allocReg();
            compileExpr(s.start, base, false);
            compileExpr(s.limit, lim, false);
            compileExpr(s.step, stp, false);
            const prepPc = emit('FORPREP', base, 0, 0);
            const loopInfo = { breakJmps: [], continueTarget: null, continueJmps: [], baseReg: base + 3 };
            loopStack.push(loopInfo);
            scopes.push(new Map([[s.varName, extVar]]));
            for (const st of s.body) compileStmt(st);
            scopes.pop();
            emit('CLOSE', base + 3, 0, 0);
            const loopPc = proto.code.length;
            for (const cj of loopInfo.continueJmps) patchJmp(cj, loopPc);
            patchJmp(prepPc, loopPc);
            emit('FORLOOP', base, (prepPc + 1) - (loopPc + 1), 0);
            for (const bj of loopInfo.breakJmps) patchJmp(bj, proto.code.length);
            loopStack.pop();
            freeTo(savedTop);
            break;
          }
          case 'GenericForStmt': {
            const base = allocReg();
            const st = allocReg();
            const vr = allocReg();
            for (let i = 0; i < s.iters.length; i++) {
              if (i < 3) {
                const isLast = (i === s.iters.length - 1);
                if (isLast && i < 2 && isMultiReturn(s.iters[i])) {
                  compileExpr(s.iters[i], base + i, true);
                  const lastInstr = proto.code[proto.code.length - 1];
                  if (lastInstr.op === 'CALL') lastInstr.c = (3 - i) + 1;
                } else {
                  compileExpr(s.iters[i], base + i, false);
                }
              }
            }
            if (s.iters.length < 3 && !isMultiReturn(s.iters[s.iters.length - 1])) {
              emit('LOADNIL', base + s.iters.length, base + 2, 0);
            }
            regTop = base + 3;
            const jmpToTfor = emit('JMP', 0, 0, 0);
            const bodyStart = proto.code.length;
            const loopInfo = { breakJmps: [], continueTarget: null, continueJmps: [], baseReg: base + 3 };
            loopStack.push(loopInfo);
            scopes.push(new Map());
            for (let i = 0; i < s.vars.length; i++) {
              const r = allocReg();
              scopes[scopes.length - 1].set(s.vars[i], r);
            }
            for (const stNode of s.body) compileStmt(stNode);
            scopes.pop();
            emit('CLOSE', base + 3, 0, 0);
            regTop = base + 3 + s.vars.length;
            const tforPc = proto.code.length;
            for (const cj of loopInfo.continueJmps) patchJmp(cj, tforPc);
            patchJmp(jmpToTfor, tforPc);
            emit('TFORLOOP', base, 0, s.vars.length);
            emit('JMP', 0, bodyStart - (proto.code.length + 1), 0);
            for (const bj of loopInfo.breakJmps) patchJmp(bj, proto.code.length);
            loopStack.pop();
            freeTo(savedTop);
            break;
          }
          case 'BreakStmt': {
            const li = loopStack[loopStack.length - 1];
            if (!li) throw new Error(`'break' outside loop at line ${s.line}`);
            emit('CLOSE', li.baseReg, 0, 0);
            li.breakJmps.push(emit('JMP', 0, 0, 0));
            break;
          }
          case 'ContinueStmt': {
            const li = loopStack[loopStack.length - 1];
            if (!li) throw new Error(`'continue' outside loop at line ${s.line}`);
            emit('CLOSE', li.baseReg, 0, 0);
            if (li.continueTarget !== null) {
              emit('JMP', 0, li.continueTarget - (proto.code.length + 1), 0);
            } else {
              li.continueJmps.push(emit('JMP', 0, 0, 0));
            }
            break;
          }
          case 'ReturnStmt': {
            if (s.values.length === 0) {
              emit('RETURN', 0, 1, 0);
            } else {
              const base = regTop;
              let lastMulti = false;
              for (let i = 0; i < s.values.length; i++) {
                const dest = allocReg();
                const isLast = (i === s.values.length - 1);
                if (isLast && isMultiReturn(s.values[i])) {
                  compileExpr(s.values[i], dest, true);
                  lastMulti = true;
                } else {
                  compileExpr(s.values[i], dest, false);
                }
              }
              emit('RETURN', base, lastMulti ? 0 : (s.values.length + 1), 0);
            }
            freeTo(savedTop);
            break;
          }
        }
      }

      for (const s of body) compileStmt(s);
      emit('RETURN', 0, 1, 0);
      if (rng && proto.consts.length > 1) {
        const perm = rng.shuffle(Array.from({ length: proto.consts.length }, (_, i) => i));
        const inv = new Array(perm.length);
        const newConsts = new Array(perm.length);
        for (let i = 0; i < perm.length; i++) {
          inv[perm[i]] = i;
          newConsts[i] = proto.consts[perm[i]];
        }
        proto.consts = newConsts;
        for (const ins of proto.code) {
          if (ins.op === 'LOADK' || ins.op === 'GETGLOBAL' || ins.op === 'SETGLOBAL') {
            ins.b = inv[ins.b];
          }
        }
      }
      return proto;
    }

    compileProto.parentCtx = null;
    const root = compileProto([], true, ast.body);

    if (opts && opts.junkInjection && rng) {
      const maxDecoys = Math.max(0, Math.min(6, Number(opts.decoyPrototypes !== undefined ? opts.decoyPrototypes : 3)));
      const decoyCount = maxDecoys === 0 ? 0 : rng.nextInt(Math.min(1, maxDecoys), maxDecoys);
      for (let d = 0; d < decoyCount; d++) {
        root.protos.push({
          params: rng.nextInt(1, 3),
          isVararg: 0,
          maxStack: 6,
          consts: ['_ENV', 'HttpGet', 'LoadAsset', 'Kick', 'ReplicatedStorage', rng.nextInt(1000, 99999)],
          code: [
            { op: 'GETGLOBAL', a: 0, b: 0, c: 0 },
            { op: 'LOADK', a: 1, b: 1, c: 0 },
            { op: 'ADD', a: 2, b: 0, c: 1 },
            { op: 'RETURN', a: 2, b: 2, c: 0 }
          ],
          protos: [],
          upvals: []
        });
      }
    }
    return root;
  }

  // =========================================================================
  // 5. v4 Extreme Fortress VM Emitter (3-Round S-Box + Feistel + LCG + Active Anti-Tamper)
  // =========================================================================

  // =========================================================================
  // V9 SOVEREIGN HELPERS: Junk AST, Forensic Watermark, Multi-File Bundler
  // =========================================================================
  
  // =========================================================================
  // LURAPH v14/v15-INSPIRED COMPILE-TIME MACRO & DEAD-BRANCH OPTIMIZER PASS
  // Supports both LPH_* and AEGIS_* macros:
  //   - LPH_OBFUSCATED / AEGIS_OBFUSCATED (compile-time true + dead-branch elimination)
  //   - LPH_LINE / AEGIS_LINE (compile-time source line constant)
  //   - LPH_ENCSTR / LPH_STRENC / AEGIS_ENCSTR (per-callsite algebraic string cipher)
  //   - LPH_ENCNUM / LPH_NUMENC / AEGIS_ENCNUM (MBA / multi-term number encryption)
  //   - LPH_OPAQUE(true|false) / AEGIS_OPAQUE (mathematically guaranteed opaque predicate)
  //   - LPH_NO_VIRTUALIZE / LPH_JIT / LPH_JIT_MAX / AEGIS_JIT (unwrap hints)
  //   - LPH_ATTRIBUTES / LPH_PRESET (compile-time attribute no-op stripping)
  // =========================================================================
  function applyLuraphMacros(ast, rng, macroStats) {
    if (!ast || !Array.isArray(ast.body)) return;

    function makeOpaquePredicate(truthValue) {
      const k = rng.nextInt(13, 997);
      const c = rng.nextInt(7, 193);
      if (truthValue) {
        // ((k * (k + 1)) % 2 == 0) -> always true for all integers k
        return {
          type: 'BinExpr', op: '==',
          left: {
            type: 'BinExpr', op: '%',
            left: {
              type: 'BinExpr', op: '*',
              left: { type: 'Number', value: k },
              right: { type: 'BinExpr', op: '+', left: { type: 'Number', value: k }, right: { type: 'Number', value: 1 } }
            },
            right: { type: 'Number', value: 2 }
          },
          right: { type: 'Number', value: 0 }
        };
      } else {
        // ((k * k + c) < 0) -> always false for positive c
        return {
          type: 'BinExpr', op: '<',
          left: {
            type: 'BinExpr', op: '+',
            left: { type: 'BinExpr', op: '*', left: { type: 'Number', value: k }, right: { type: 'Number', value: k } },
            right: { type: 'Number', value: c }
          },
          right: { type: 'Number', value: 0 }
        };
      }
    }

    function makeEncryptedNumber(numVal) {
      if (typeof numVal !== 'number' || !Number.isFinite(numVal)) {
        return { type: 'Number', value: numVal };
      }
      if (Number.isInteger(numVal) && Math.abs(numVal) <= 1e9) {
        // Multi-term algebraic split: (a * b + c) - d == numVal
        const a = rng.nextInt(11, 251);
        const b = rng.nextInt(13, 257);
        const d = rng.nextInt(100, 9999);
        const c = numVal + d - (a * b);
        return {
          type: 'BinExpr', op: '-',
          left: {
            type: 'BinExpr', op: '+',
            left: { type: 'BinExpr', op: '*', left: { type: 'Number', value: a }, right: { type: 'Number', value: b } },
            right: { type: 'Number', value: c }
          },
          right: { type: 'Number', value: d }
        };
      }
      // Floating-point exact split: (numVal + salt) - salt
      const salt = rng.nextInt(17, 4096) + 0.25;
      return {
        type: 'BinExpr', op: '-',
        left: { type: 'Number', value: numVal + salt },
        right: { type: 'Number', value: salt }
      };
    }

    function makeEncryptedString(strVal) {
      if (typeof strVal !== 'string' || strVal.length === 0) {
        return { type: 'String', value: '' };
      }
      // Encode each byte as ((encByte - offset) % 256) via string.char(...)
      const args = [];
      const baseSalt = rng.nextInt(19, 211);
      const stepMul = rng.nextInt(3, 31);
      for (let i = 0; i < strVal.length; i++) {
        const b = strVal.charCodeAt(i) & 0xFF;
        const mask = (baseSalt + (i + 1) * stepMul) & 0xFF;
        const enc = (b + mask) % 256;
        // Runtime expression: ((enc - mask + 256) % 256)
        args.push({
          type: 'BinExpr', op: '%',
          left: {
            type: 'BinExpr', op: '+',
            left: {
              type: 'BinExpr', op: '-',
              left: { type: 'Number', value: enc },
              right: { type: 'Number', value: mask }
            },
            right: { type: 'Number', value: 256 }
          },
          right: { type: 'Number', value: 256 }
        });
      }
      return {
        type: 'CallExpr',
        callee: {
          type: 'MemberExpr',
          object: { type: 'Ident', name: 'string' },
          prop: 'char'
        },
        args
      };
    }

    function strToUtf8(s) {
      const out = [];
      for (let i = 0; i < s.length; i++) {
        let cp = s.charCodeAt(i);
        if (cp >= 0xD800 && cp <= 0xDBFF && i + 1 < s.length) {
          const lo = s.charCodeAt(++i);
          cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
        }
        if (cp < 0x80) out.push(cp);
        else if (cp < 0x800) out.push(0xC0 | (cp >> 6), 0x80 | (cp & 0x3F));
        else if (cp < 0x10000) out.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
        else out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      }
      return out;
    }

    function makeKeyedEncryptedFunction(fnExpr, keyStr, runtimeKeyExpr) {
      // Polynomial hash mod 65521 (exact in Lua 5.1 / 5.3 / Luau doubles & ints)
      const kb = strToUtf8(keyStr);
      let keyHash = 17;
      for (let i = 0; i < kb.length; i++) {
        keyHash = (keyHash * 31 + kb[i]) % 65521;
      }

      const uid = rng.nextInt(10000, 999999);
      const vIn = `__ef_in_${uid}`;
      const vKey = `__ef_k_${uid}`;
      const vStr = `__ef_s_${uid}`;
      const vIdx = `__ef_i_${uid}`;
      const vDs = `__ef_ds_${uid}`;
      const vTbl = `__ef_t_${uid}`;
      const vSalt = `__ef_sl_${uid}`;
      const vStep = `__ef_st_${uid}`;
      const vOut = `__ef_r_${uid}`;

      function encStrExpr(val) {
        if (typeof val !== 'string' || val.length === 0) {
          return { type: 'String', value: '' };
        }
        const raw = strToUtf8(val);
        const salt = rng.nextInt(13, 239);
        const step = rng.nextInt(3, 47);
        const fields = [];
        for (let i = 0; i < raw.length; i++) {
          const mask = (keyHash + (i + 1) * step + salt) % 256;
          const enc = (raw[i] + mask) % 256;
          fields.push({ kind: 'array', val: { type: 'Number', value: enc } });
        }
        return {
          type: 'CallExpr',
          callee: { type: 'Ident', name: vDs },
          args: [
            { type: 'TableExpr', fields },
            { type: 'Number', value: salt },
            { type: 'Number', value: step }
          ]
        };
      }

      function encNumExpr(val) {
        if (typeof val !== 'number' || !Number.isFinite(val)) {
          return { type: 'Number', value: val };
        }
        if (Number.isInteger(val) && Math.abs(val) <= 1e9) {
          const mult = rng.nextInt(3, 19);
          const off = val + keyHash * mult;
          return {
            type: 'BinExpr', op: '-',
            left: { type: 'Number', value: off },
            right: {
              type: 'BinExpr', op: '*',
              left: { type: 'Ident', name: vKey },
              right: { type: 'Number', value: mult }
            }
          };
        }
        return {
          type: 'BinExpr', op: '-',
          left: { type: 'Number', value: val + keyHash },
          right: { type: 'Ident', name: vKey }
        };
      }

      function walkExpr(n) {
        if (!n || typeof n !== 'object') return n;
        if (n.type === 'String') return encStrExpr(n.value);
        if (n.type === 'Number') return encNumExpr(n.value);
        if (n.type === 'CallExpr') {
          n.callee = walkExpr(n.callee);
          n.args = (n.args || []).map(walkExpr);
        } else if (n.type === 'MethodCallExpr') {
          n.object = walkExpr(n.object);
          n.args = (n.args || []).map(walkExpr);
        } else if (n.type === 'BinExpr') {
          n.left = walkExpr(n.left);
          n.right = walkExpr(n.right);
        } else if (n.type === 'UnaryExpr') {
          n.arg = walkExpr(n.arg);
        } else if (n.type === 'ParenExpr') {
          n.expr = walkExpr(n.expr);
        } else if (n.type === 'IndexExpr') {
          n.object = walkExpr(n.object);
          n.index = walkExpr(n.index);
        } else if (n.type === 'MemberExpr') {
          n.object = walkExpr(n.object);
        } else if (n.type === 'TableExpr') {
          for (const f of (n.fields || [])) {
            if (f.key) f.key = walkExpr(f.key);
            if (f.val) f.val = walkExpr(f.val); if (f.value) f.value = walkExpr(f.value);
          }
        } else if (n.type === 'FunctionExpr') {
          n.body = walkBlock(n.body);
        } else if (n.type === 'IfExpr') {
          n.cond = walkExpr(n.cond);
          n.thenExpr = walkExpr(n.thenExpr);
          for (const el of (n.elseifs || [])) {
            el.cond = walkExpr(el.cond);
            el.expr = walkExpr(el.expr);
          }
          n.elseExpr = walkExpr(n.elseExpr);
        }
        return n;
      }

      function walkBlock(stmts) {
        if (!Array.isArray(stmts)) return stmts;
        for (const st of stmts) {
          if (!st) continue;
          if (st.type === 'LocalStmt') {
            st.init = (st.init || []).map(walkExpr);
          } else if (st.type === 'AssignStmt') {
            st.targets = (st.targets || []).map(walkExpr);
            st.values = (st.values || []).map(walkExpr);
          } else if (st.type === 'CompoundAssignStmt') {
            st.target = walkExpr(st.target);
            st.value = walkExpr(st.value);
          } else if (st.type === 'ExprStmt') {
            st.expr = walkExpr(st.expr);
          } else if (st.type === 'ReturnStmt') {
            st.values = (st.values || []).map(walkExpr);
          } else if (st.type === 'DoStmt') {
            st.body = walkBlock(st.body);
          } else if (st.type === 'IfStmt') {
            for (const cl of (st.clauses || [])) {
              cl.cond = walkExpr(cl.cond);
              cl.body = walkBlock(cl.body);
            }
            if (st.elseBody) st.elseBody = walkBlock(st.elseBody);
          } else if (st.type === 'WhileStmt') {
            st.cond = walkExpr(st.cond);
            st.body = walkBlock(st.body);
          } else if (st.type === 'RepeatStmt') {
            st.body = walkBlock(st.body);
            st.cond = walkExpr(st.cond);
          } else if (st.type === 'NumericForStmt') {
            st.start = walkExpr(st.start);
            if (st.limit) st.limit = walkExpr(st.limit);
            if (st.step) st.step = walkExpr(st.step);
            st.body = walkBlock(st.body);
          } else if (st.type === 'GenericForStmt') {
            st.iters = (st.iters || []).map(walkExpr);
            st.body = walkBlock(st.body);
          } else if (st.type === 'LocalFuncStmt' || st.type === 'FuncStmt') {
            if (st.func && st.func.body) st.func.body = walkBlock(st.func.body);
            else if (st.body) st.body = walkBlock(st.body);
          }
        }
        return stmts;
      }

      fnExpr.body = walkBlock(fnExpr.body);

      // Build runtime IIFE that hashes runtimeKeyExpr (keyStr is completely stripped!)
      const iifeBody = [
        { type: 'LocalStmt', names: [vKey], init: [{ type: 'Number', value: 17 }] },
        {
          type: 'LocalStmt', names: [vStr],
          init: [{
            type: 'CallExpr',
            callee: { type: 'Ident', name: 'tostring' },
            args: [{
              type: 'BinExpr', op: 'or',
              left: { type: 'Ident', name: vIn },
              right: { type: 'String', value: '' }
            }]
          }]
        },
        {
          type: 'NumericForStmt',
          varName: vIdx,
          start: { type: 'Number', value: 1 },
          limit: { type: 'UnaryExpr', op: '#', arg: { type: 'Ident', name: vStr } },
          step: { type: 'Number', value: 1 },
          body: [{
            type: 'AssignStmt',
            targets: [{ type: 'Ident', name: vKey }],
            values: [{
              type: 'BinExpr', op: '%',
              left: {
                type: 'BinExpr', op: '+',
                left: {
                  type: 'BinExpr', op: '*',
                  left: { type: 'Ident', name: vKey },
                  right: { type: 'Number', value: 31 }
                },
                right: {
                  type: 'CallExpr',
                  callee: { type: 'MemberExpr', object: { type: 'Ident', name: 'string' }, prop: 'byte' },
                  args: [{ type: 'Ident', name: vStr }, { type: 'Ident', name: vIdx }]
                }
              },
              right: { type: 'Number', value: 65521 }
            }]
          }]
        },
        {
          type: 'LocalFuncStmt',
          name: vDs,
          func: {
            type: 'FunctionExpr',
            params: [vTbl, vSalt, vStep],
            isVararg: false,
            body: [
            { type: 'LocalStmt', names: [vOut], init: [{ type: 'String', value: '' }] },
            {
              type: 'NumericForStmt',
              varName: vIdx,
              start: { type: 'Number', value: 1 },
              limit: { type: 'UnaryExpr', op: '#', arg: { type: 'Ident', name: vTbl } },
              step: { type: 'Number', value: 1 },
              body: [{
                type: 'AssignStmt',
                targets: [{ type: 'Ident', name: vOut }],
                values: [{
                  type: 'BinExpr', op: '..',
                  left: { type: 'Ident', name: vOut },
                  right: {
                    type: 'CallExpr',
                    callee: { type: 'MemberExpr', object: { type: 'Ident', name: 'string' }, prop: 'char' },
                    args: [{
                      type: 'BinExpr', op: '%',
                      left: {
                        type: 'BinExpr', op: '+',
                        left: {
                          type: 'BinExpr', op: '-',
                          left: { type: 'IndexExpr', object: { type: 'Ident', name: vTbl }, index: { type: 'Ident', name: vIdx } },
                          right: {
                            type: 'BinExpr', op: '%',
                            left: {
                              type: 'BinExpr', op: '+',
                              left: {
                                type: 'BinExpr', op: '+',
                                left: { type: 'Ident', name: vKey },
                                right: {
                                  type: 'BinExpr', op: '*',
                                  left: { type: 'Ident', name: vIdx },
                                  right: { type: 'Ident', name: vStep }
                                }
                              },
                              right: { type: 'Ident', name: vSalt }
                            },
                            right: { type: 'Number', value: 256 }
                          }
                        },
                        right: { type: 'Number', value: 256 }
                      },
                      right: { type: 'Number', value: 256 }
                    }]
                  }
                }]
              }]
            },
            { type: 'ReturnStmt', values: [{ type: 'Ident', name: vOut }] }
          ]
          }
        },
        { type: 'ReturnStmt', values: [fnExpr] }
      ];

      return {
        type: 'CallExpr',
        callee: {
          type: 'ParenExpr',
          expr: {
            type: 'FunctionExpr',
            params: [vIn],
            isVararg: false,
            body: iifeBody
          }
        },
        args: [runtimeKeyExpr]
      };
    }

    function evalStaticBool(expr) {
      if (!expr) return null;
      if (expr.type === 'Bool') return expr.value;
      if (expr.type === 'ParenExpr') return evalStaticBool(expr.expr);
      if (expr.type === 'UnaryExpr' && expr.op === 'not') {
        const inner = evalStaticBool(expr.arg);
        return inner === null ? null : !inner;
      }
      if (expr.type === 'BinExpr') {
        if (expr.op === '==') {
          const l = evalStaticBool(expr.left);
          const r = evalStaticBool(expr.right);
          if (l !== null && r !== null) return l === r;
        } else if (expr.op === '~=') {
          const l = evalStaticBool(expr.left);
          const r = evalStaticBool(expr.right);
          if (l !== null && r !== null) return l !== r;
        }
      }
      return null;
    }

    function extractNumericLiteral(expr) {
      if (!expr) return null;
      if (expr.type === 'Number') return expr.value;
      if (expr.type === 'ParenExpr') return extractNumericLiteral(expr.expr);
      if (expr.type === 'UnaryExpr' && expr.op === '-') {
        const inner = extractNumericLiteral(expr.arg);
        return inner === null ? null : -inner;
      }
      return null;
    }

    function transformExpr(node) {
      if (!node || typeof node !== 'object') return node;

      // Identifier macros: LPH_OBFUSCATED / AEGIS_OBFUSCATED, LPH_LINE / AEGIS_LINE
      if (node.type === 'Ident') {
        if (node.name === 'LPH_OBFUSCATED' || node.name === 'AEGIS_OBFUSCATED') {
          macroStats.obfuscatedFlags++;
          return { type: 'Bool', value: true, line: node.line };
        }
        if (node.name === 'LPH_LINE' || node.name === 'AEGIS_LINE') {
          macroStats.lineMacros++;
          return { type: 'Number', value: node.line || 1, line: node.line };
        }
        return node;
      }

      // Call macros: LPH_ENCFUNC, LPH_ENCSTR, LPH_ENCNUM, LPH_OPAQUE, LPH_NO_VIRTUALIZE, LPH_JIT, etc.
      if (node.type === 'CallExpr' && node.callee && node.callee.type === 'Ident') {
        const fn = node.callee.name;
        if (
          (fn === 'LPH_ENCFUNC' || fn === 'LPH_FUNCENC' || fn === 'AEGIS_ENCFUNC') &&
          node.args && node.args.length >= 3 &&
          node.args[0] && node.args[0].type === 'FunctionExpr' &&
          node.args[1] && node.args[1].type === 'String'
        ) {
          const targetFn = transformExpr(node.args[0]);
          const compileKey = node.args[1].value;
          const runtimeKeyExpr = transformExpr(node.args[2]);
          macroStats.encFuncs = (macroStats.encFuncs || 0) + 1;
          return makeKeyedEncryptedFunction(targetFn, compileKey, runtimeKeyExpr);
        }
        const args = (node.args || []).map(transformExpr);

        if ((fn === 'LPH_ENCSTR' || fn === 'LPH_STRENC' || fn === 'AEGIS_ENCSTR') && args.length >= 1 && args[0].type === 'String') {
          macroStats.encStrings++;
          return makeEncryptedString(args[0].value);
        }
        if ((fn === 'LPH_ENCNUM' || fn === 'LPH_NUMENC' || fn === 'AEGIS_ENCNUM') && args.length >= 1) {
          const numVal = extractNumericLiteral(args[0]);
          if (numVal !== null) {
            macroStats.encNumbers++;
            return makeEncryptedNumber(numVal);
          }
        }
        if ((fn === 'LPH_OPAQUE' || fn === 'AEGIS_OPAQUE') && args.length >= 1) {
          const bVal = evalStaticBool(args[0]);
          if (bVal !== null) {
            macroStats.opaquePredicates++;
            return makeOpaquePredicate(bVal);
          }
        }
        if (
          fn === 'LPH_NO_VIRTUALIZE' || fn === 'LPH_JIT' || fn === 'LPH_JIT_MAX' ||
          fn === 'AEGIS_NO_VIRTUALIZE' || fn === 'AEGIS_JIT'
        ) {
          macroStats.unwrappedHints++;
          return args[0] || { type: 'Nil' };
        }
        if (fn === 'LPH_ASSUME' || fn === 'AEGIS_ASSUME') {
          macroStats.unwrappedHints++;
          return args[0] || { type: 'Nil' };
        }
        node.args = args;
        return node;
      }

      // Recurse into sub-expressions
      if (node.type === 'CallExpr') {
        node.callee = transformExpr(node.callee);
        node.args = (node.args || []).map(transformExpr);
      } else if (node.type === 'MethodCallExpr') {
        node.object = transformExpr(node.object);
        node.args = (node.args || []).map(transformExpr);
      } else if (node.type === 'BinExpr') {
        node.left = transformExpr(node.left);
        node.right = transformExpr(node.right);
        // Compile-time fold: true and X -> X; false or X -> X
        if (node.op === 'and' && node.left && node.left.type === 'Bool' && node.left.value === true) {
          return node.right;
        }
        if (node.op === 'or' && node.left && node.left.type === 'Bool' && node.left.value === false) {
          return node.right;
        }
      } else if (node.type === 'UnaryExpr') {
        node.arg = transformExpr(node.arg);
      } else if (node.type === 'ParenExpr') {
        node.expr = transformExpr(node.expr);
      } else if (node.type === 'IndexExpr') {
        node.object = transformExpr(node.object);
        node.index = transformExpr(node.index);
      } else if (node.type === 'MemberExpr') {
        node.object = transformExpr(node.object);
      } else if (node.type === 'TableExpr') {
        for (const f of (node.fields || [])) {
          if (f.key) f.key = transformExpr(f.key);
          if (f.val) f.val = transformExpr(f.val); if (f.value) f.value = transformExpr(f.value);
        }
      } else if (node.type === 'FunctionExpr') {
        node.body = transformBlock(node.body);
      } else if (node.type === 'IfExpr') {
        node.cond = transformExpr(node.cond);
        node.thenExpr = transformExpr(node.thenExpr);
        for (const el of (node.elseifs || [])) {
          el.cond = transformExpr(el.cond);
          el.expr = transformExpr(el.expr);
        }
        node.elseExpr = transformExpr(node.elseExpr);
      }
      return node;
    }

    function transformBlock(stmts) {
      if (!Array.isArray(stmts)) return stmts;
      const out = [];
      for (const st of stmts) {
        if (!st) continue;
        // Strip LPH_ATTRIBUTES(...) / AEGIS_ATTRIBUTES(...) statement calls cleanly
        if (
          st.type === 'ExprStmt' && st.expr && st.expr.type === 'CallExpr' &&
          st.expr.callee && st.expr.callee.type === 'Ident' &&
          (st.expr.callee.name === 'LPH_ATTRIBUTES' || st.expr.callee.name === 'AEGIS_ATTRIBUTES')
        ) {
          macroStats.unwrappedHints++;
          continue;
        }
        if (st.type === 'IfStmt') {
          let handledStatic = false;
          const keptClauses = [];
          let resolvedElse = st.elseBody ? transformBlock(st.elseBody) : null;
          for (const cl of (st.clauses || [])) {
            cl.cond = transformExpr(cl.cond);
            const staticVal = evalStaticBool(cl.cond);
            if (staticVal === false) {
              // Dead branch eliminated! (e.g. `if not LPH_OBFUSCATED then ... end`)
              macroStats.deadBranchesEliminated++;
              continue;
            }
            cl.body = transformBlock(cl.body);
            if (staticVal === true && keptClauses.length === 0) {
              // Always-taken first clause -> emit DoStmt, drop subsequent unreachable clauses
              macroStats.deadBranchesEliminated++;
              out.push({ type: 'DoStmt', body: cl.body, line: st.line });
              handledStatic = true;
              break;
            }
            keptClauses.push(cl);
          }
          if (!handledStatic) {
            if (keptClauses.length === 0) {
              if (resolvedElse && resolvedElse.length > 0) {
                out.push({ type: 'DoStmt', body: resolvedElse, line: st.line });
              }
            } else {
              st.clauses = keptClauses;
              st.elseBody = resolvedElse;
              out.push(st);
            }
          }
          continue;
        }
        if (st.type === 'LocalStmt') {
          st.init = (st.init || []).map(transformExpr);
        } else if (st.type === 'AssignStmt') {
          st.targets = (st.targets || []).map(transformExpr);
          st.values = (st.values || []).map(transformExpr);
        } else if (st.type === 'CompoundAssignStmt') {
          st.target = transformExpr(st.target);
          st.value = transformExpr(st.value);
        } else if (st.type === 'ExprStmt') {
          st.expr = transformExpr(st.expr);
        } else if (st.type === 'ReturnStmt') {
          st.values = (st.values || []).map(transformExpr);
        } else if (st.type === 'DoStmt') {
          st.body = transformBlock(st.body);
        } else if (st.type === 'WhileStmt') {
          st.cond = transformExpr(st.cond);
          st.body = transformBlock(st.body);
        } else if (st.type === 'RepeatStmt') {
          st.body = transformBlock(st.body);
          st.cond = transformExpr(st.cond);
        } else if (st.type === 'NumericForStmt') {
          st.start = transformExpr(st.start);
          if (st.limit) st.limit = transformExpr(st.limit);
          if (st.step) st.step = transformExpr(st.step);
          st.body = transformBlock(st.body);
        } else if (st.type === 'GenericForStmt') {
          st.iters = (st.iters || []).map(transformExpr);
          st.body = transformBlock(st.body);
        } else if (st.type === 'LocalFuncStmt' || st.type === 'FuncStmt') {
          if (st.func && st.func.body) st.func.body = transformBlock(st.func.body);
          else if (st.body) st.body = transformBlock(st.body);
        }
        out.push(st);
      }
      return out;
    }

    ast.body = transformBlock(ast.body);
  }

function injectJunkAst(ast, rng) {
    if (!ast || !Array.isArray(ast.body)) return;
    function makeOpaqueFalseIf(seedIdx) {
      const a = rng.nextInt(17, 199);
      const b = rng.nextInt(23, 251);
      const lhs = {
        type: 'BinExpr', op: '+',
        left: { type: 'BinExpr', op: '*', left: { type: 'Number', value: a }, right: { type: 'Number', value: a } },
        right: { type: 'Number', value: b }
      };
      const rhs = { type: 'Number', value: a * a + b + rng.nextInt(1, 7) };
      const jName1 = '__v9j_' + seedIdx + '_' + rng.nextInt(10, 99);
      const jName2 = '__v9k_' + seedIdx + '_' + rng.nextInt(10, 99);
      const deadBody = [
        {
          type: 'LocalStmt',
          names: [jName1, jName2],
          init: [
            { type: 'Number', value: rng.nextInt(100, 9999) },
            { type: 'String', value: 'v9_' + rng.nextU32().toString(36) }
          ]
        },
        {
          type: 'AssignStmt',
          targets: [{ type: 'Ident', name: jName1 }],
          values: [{
            type: 'BinExpr', op: '+',
            left: { type: 'BinExpr', op: '*', left: { type: 'Ident', name: jName1 }, right: { type: 'Number', value: rng.nextInt(3, 19) } },
            right: { type: 'Number', value: rng.nextInt(11, 97) }
          }]
        }
      ];
      return {
        type: 'IfStmt',
        clauses: [{ cond: { type: 'BinExpr', op: '==', left: lhs, right: rhs }, body: deadBody }],
        elseBody: null
      };
    }
    let counter = 0;
    function walkBlock(stmts, depth) {
      if (!Array.isArray(stmts) || depth > 4) return;
      // Inject 1 dead branch at start of block (safe before any return)
      if (stmts.length > 0 && stmts[0].type !== 'ReturnStmt') {
        stmts.unshift(makeOpaqueFalseIf(++counter));
      }
      for (let i = 0; i < stmts.length; i++) {
        const s = stmts[i];
        if (!s) continue;
        if (s.type === 'LocalFuncStmt' && s.body) walkBlock(s.body, depth + 1);
        else if (s.type === 'WhileStmt' && s.body) walkBlock(s.body, depth + 1);
        else if (s.type === 'NumericForStmt' && s.body) walkBlock(s.body, depth + 1);
        else if (s.type === 'GenericForStmt' && s.body) walkBlock(s.body, depth + 1);
        else if (s.type === 'IfStmt' && s.clauses) {
          for (const cl of s.clauses) {
            if (cl.body && cl.cond && !(cl.cond.type === 'BinExpr' && cl.cond.op === '==')) {
              walkBlock(cl.body, depth + 1);
            }
          }
          if (s.elseBody) walkBlock(s.elseBody, depth + 1);
        }
      }
    }
    walkBlock(ast.body, 0);
  }

  function encodeForensicDecoySbox(rng, forensicId) {
    const bytes = new Uint8Array(256);
    for (let i = 0; i < 256; i++) bytes[i] = rng.nextInt(0, 255);
    const cleanId = (typeof forensicId === 'string') ? forensicId.trim() : '';
    if (cleanId.length > 0) {
      // UTF-8 encode forensicId (max 120 bytes)
      const utf8 = [];
      for (let i = 0; i < cleanId.length && utf8.length < 120; i++) {
        const c = cleanId.charCodeAt(i);
        if (c < 0x80) utf8.push(c);
        else if (c < 0x800) utf8.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
        else utf8.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
      }
      const s0 = bytes[252], s1 = bytes[253], s2 = bytes[254], s3 = bytes[255];
      let crc1 = 0x5A, crc2 = 0xA5;
      for (let i = 0; i < utf8.length; i++) {
        crc1 = (crc1 ^ utf8[i]) & 0xFF;
        crc2 = ((crc2 + utf8[i] * 7 + i) & 0xFF);
      }
      const payload = [0xA9, 0x5C, 0x3E, utf8.length & 0xFF, ...utf8, crc1, crc2];
      for (let i = 0; i < payload.length; i++) {
        const k = (s0 * 31 + s1 * 17 + i * (s2 | 1) + s3) & 0xFF;
        bytes[i] = (payload[i] ^ k) & 0xFF;
      }
    }
    let hex = '';
    for (let i = 0; i < 256; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return hex;
  }

  function extractForensicId(obfuscatedCode) {
    if (typeof obfuscatedCode !== 'string' || obfuscatedCode.length < 512) {
      return { found: false, forensicId: null };
    }
    const hexRe = /"([0-9a-fA-F]{512})"/g;
    let m;
    while ((m = hexRe.exec(obfuscatedCode)) !== null) {
      const hex = m[1];
      const bytes = new Uint8Array(256);
      for (let i = 0; i < 256; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      const s0 = bytes[252], s1 = bytes[253], s2 = bytes[254], s3 = bytes[255];
      const dec = (idx) => (bytes[idx] ^ ((s0 * 31 + s1 * 17 + idx * (s2 | 1) + s3) & 0xFF)) & 0xFF;
      if (dec(0) === 0xA9 && dec(1) === 0x5C && dec(2) === 0x3E) {
        const len = dec(3);
        if (len >= 1 && len <= 120) {
          const utf8 = [];
          let crc1 = 0x5A, crc2 = 0xA5;
          for (let i = 0; i < len; i++) {
            const b = dec(4 + i);
            utf8.push(b);
            crc1 = (crc1 ^ b) & 0xFF;
            crc2 = ((crc2 + b * 7 + i) & 0xFF);
          }
          if (dec(4 + len) === crc1 && dec(5 + len) === crc2) {
            // Decode UTF-8
            let out = '';
            for (let i = 0; i < utf8.length;) {
              const b0 = utf8[i++];
              if (b0 < 0x80) out += String.fromCharCode(b0);
              else if ((b0 & 0xE0) === 0xC0) out += String.fromCharCode(((b0 & 0x1F) << 6) | (utf8[i++] & 0x3F));
              else out += String.fromCharCode(((b0 & 0x0F) << 12) | ((utf8[i++] & 0x3F) << 6) | (utf8[i++] & 0x3F));
            }
            return { found: true, forensicId: out };
          }
        }
      }
    }
    return { found: false, forensicId: null };
  }

  function bundleModules(modules, entryName) {
    if (!Array.isArray(modules) || modules.length === 0) return '';
    const norm = (name) => String(name || '').trim().replace(/^\.\//, '').replace(/\.(luau|lua)$/i, '');
    const entry = norm(entryName || modules[0].name);
    const lines = [];
    lines.push('local __v9_mods = {}');
    lines.push('local __v9_cache = {}');
    lines.push('local __v9_orig_req = require');
    lines.push('local function require(target)');
    lines.push('  if type(target) == "string" then');
    lines.push('    local k = string.gsub(string.gsub(target, "^%./", ""), "%.luau?$", "")');
    lines.push('    if __v9_cache[k] ~= nil then return __v9_cache[k] end');
    lines.push('    if __v9_mods[k] then');
    lines.push('      local res = __v9_mods[k]()');
    lines.push('      if res == nil then res = true end');
    lines.push('      __v9_cache[k] = res');
    lines.push('      return res');
    lines.push('    end');
    lines.push('  end');
    lines.push('  if __v9_orig_req then return __v9_orig_req(target) end');
    lines.push('  error("Module not found: " .. tostring(target))');
    lines.push('end');
    for (const mod of modules) {
      const key = norm(mod.name);
      lines.push(`__v9_mods[${JSON.stringify(key)}] = function()`);
      lines.push(mod.code || '');
      lines.push('end');
    }
    lines.push(`return require(${JSON.stringify(entry)})`);
    return lines.join('\n');
  }

  function obfuscate(source, options = {}) {
    const seed = options.seed !== undefined ? (options.seed >>> 0) : ((Math.random() * 0xFFFFFFFF) >>> 0);
    const rng = createRNG(seed);
    function sanitizePrefix(raw) {
      if (!raw || typeof raw !== 'string') return '';
      const map = { 'ç':'c','Ç':'C','ğ':'g','Ğ':'G','ı':'i','İ':'I','ö':'o','Ö':'O','ş':'s','Ş':'S','ü':'u','Ü':'U' };
      let s = raw.replace(/[çÇğĞıİöÖşŞüÜ]/g, ch => map[ch] || ch).replace(/[^A-Za-z0-9_]/g, '');
      if (!s) return '';
      if (/^[0-9]/.test(s)) s = '_' + s;
      return s;
    }
    const isInnerFast = Boolean(options.doubleVmify && !options._isStage2);
    const vmProfile = (options.vmProfile === 'opal' || options.vmProfile === 'onyx') ? options.vmProfile : 'custom';
    const isOpal = vmProfile === 'opal';
    const isOnyx = vmProfile === 'onyx';
    const opts = {
      vmProfile,
      enableMacros: options.enableMacros !== false,
      vmCompression: options.vmCompression !== false,
      multiIsa: options.multiIsa !== false,
      robloxAntiFreeze: options.robloxAntiFreeze !== false,
      controlFlowFlattening: options.controlFlowFlattening !== false,
      constantEncryption: options.constantEncryption !== false,
      antiTamper: options.antiTamper !== false,
      antiHook: options.antiHook !== false,
      antiDump: options.antiDump !== false,
      antiSpy: options.antiSpy !== false,
      mbaNumbers: options.mbaNumbers !== false,
      superoperators: options.superoperators !== false,
      junkInjection: options.junkInjection !== false,
      fakeOpcodeCount: options.fakeOpcodeCount !== undefined ? Math.max(0, Math.min(40, Number(options.fakeOpcodeCount))) : 40,
      ephemeralConstants: options.ephemeralConstants !== false,
      envProxy: options.envProxy !== false,
      decoyPrototypes: options.decoyPrototypes !== undefined ? Math.max(0, Math.min(6, Number(options.decoyPrototypes))) : 3,
      identStyle: options.identStyle || 'lIlI',
      varPrefix: sanitizePrefix(options.varPrefix || ''),
      varLength: Math.max(4, Math.min(16, Number(options.varLength || 10))),
      tamperMessage: (typeof options.tamperMessage === 'string' && options.tamperMessage.length > 0) ? options.tamperMessage : 'hell nah',
      watermark: typeof options.watermark === 'string' ? options.watermark.trim() : '',
      wasmCore: options.wasmCore || null,
      minify: options.minify !== false,
      heterogeneousVm: options.heterogeneousVm !== false,
      vmArch: options.vmArch === 'stack' ? 'stack' : 'register',
      rollingOpcodes: options.rollingOpcodes !== false,
      registerPermutation: options.registerPermutation !== false,
      stringSplitting: options.stringSplitting !== false,
      junkAst: options.junkAst !== false,
      antiTiming: options.antiTiming !== false,
      placeIdLock: typeof options.placeIdLock === 'string' ? options.placeIdLock.trim() : '',
      forensicId: typeof options.forensicId === 'string' ? options.forensicId.trim() : '',
      loadingNotice: options.loadingNotice !== undefined ? Boolean(options.loadingNotice) : Boolean(options.doubleVmify)
    };

    if (isOpal) {
      // Luraph v15 OPAL-inspired balanced profile (flat-array fast dispatch + full payload crypto)
      opts.fakeOpcodeCount = Math.min(opts.fakeOpcodeCount, 12);
      opts.decoyPrototypes = Math.min(opts.decoyPrototypes, 1);
      opts.junkAst = false;
      opts.registerPermutation = false;
      if (options.ephemeralConstants === undefined) opts.ephemeralConstants = false;
    } else if (isOnyx) {
      // Luraph v15 ONYX-inspired maximum hardening profile
      opts.fakeOpcodeCount = Math.max(opts.fakeOpcodeCount, 40);
      opts.decoyPrototypes = Math.max(opts.decoyPrototypes, 4);
      opts.controlFlowFlattening = true;
      opts.mbaNumbers = true;
      opts.rollingOpcodes = true;
      opts.registerPermutation = true;
      opts.stringSplitting = true;
      opts.junkAst = true;
    }

    const tokens = tokenize(source);
    const ast = parse(tokens);
    const macroStats = { obfuscatedFlags: 0, lineMacros: 0, encStrings: 0, encNumbers: 0, encFuncs: 0, opaquePredicates: 0, unwrappedHints: 0, deadBranchesEliminated: 0 };
    if (opts.enableMacros && !options._isStage2) {
      applyLuraphMacros(ast, rng, macroStats);
    }
    if (opts.junkAst && !options._isStage2) {
      injectJunkAst(ast, rng);
    }
    const rootProto = compileChunk(ast, rng, opts);

    // Randomize opcode mapping including 20 fake/decoy opcodes
    const activeFakes = opts.junkInjection ? FAKE_OPS.slice(0, opts.fakeOpcodeCount) : [];
    const allOps = REAL_OPS.concat(activeFakes);
    const opPerm = rng.shuffle(allOps);
    const opMap = {};
    opPerm.forEach((name, idx) => { opMap[name] = idx; });

    // 256-byte bijective S-Box
    const sbox = rng.shuffle(Array.from({ length: 256 }, (_, idx) => idx));
    const invSbox = new Array(256);
    for (let i = 0; i < 256; i++) invSbox[sbox[i]] = i;
    const sboxMask = rng.nextInt(19, 233);

    // Per-build randomized cipher parameters (strictly < 2^31-1 intermediate product for Fengari/Lua5.3/LuaJIT/Luau)
    const lcgA = (rng.nextInt(100, 250) * 4) + 1;
    const lcgC = (rng.nextInt(1000, 50000) * 2) + 1;
    const streamMul = rng.nextInt(3, 37);
    const strMul = rng.nextInt(5, 29);
    const strFbMul = (rng.nextInt(3, 27) | 1);
    const numMul = rng.nextInt(5, 29);
    const opQuadSalt = rng.nextInt(1, 13);
    const aQuadSalt = rng.nextInt(1, 17);
    const bQuadSalt = rng.nextInt(1, 17);
    const cQuadSalt = rng.nextInt(1, 17);
    const aRollMul = rng.nextInt(3, 59);
    const bRollMul = rng.nextInt(3, 59);
    const cRollMul = rng.nextInt(3, 59);
    const fbMul = rng.nextInt(3, 19) | 1;
    const fbAdd = rng.nextInt(11, 241);
    const strSeedXor = rng.nextInt(17, 241);
    const chkInit = rng.nextInt(100000, 999999);
    const chkPrime = (rng.nextInt(150, 490) * 2) + 1;
    const feistelKey1 = rng.nextInt(13, 241);
    const feistelKey2 = rng.nextInt(17, 239);

    // Per-instruction PC-dependent encryption salts
    const opSalt1 = rng.nextInt(3, 61);
    const opSalt2 = rng.nextInt(7, 251);
    const aSalt1 = rng.nextInt(11, 97);
    const aSalt2 = rng.nextInt(1000, 65000);
    const bSalt1 = rng.nextInt(13, 89);
    const bSalt2 = rng.nextInt(1000, 65000);
    const cSalt1 = rng.nextInt(17, 83);
    const cSalt2 = rng.nextInt(1000, 65000);

    // Shuffled instruction & proto layouts & constant tags
    const iOrder = rng.shuffle([1, 2, 3, 4]);
    const idxOp = iOrder[0], idxA = iOrder[1], idxB = iOrder[2], idxC = iOrder[3];

    const rollMul = (rng.nextInt(3, 125) * 2) + 1;
    const rollAdd = rng.nextInt(11, 241);

    const tagPool = rng.shuffle([19, 47, 83, 137, 173, 211, 239]);
    const tagNil = tagPool[0], tagNum = tagPool[1], tagStr = tagPool[2], tagStrSplit = tagPool[3];

    const pKeySet = new Set();
    function nextProtoKey() {
      let k;
      do { k = rng.nextInt(107, 9887); } while (pKeySet.has(k));
      pKeySet.add(k);
      return k;
    }
    const idxParams = nextProtoKey(), idxVararg = nextProtoKey(), idxStack = nextProtoKey();
    const idxConsts = nextProtoKey(), idxUpvals = nextProtoKey(), idxCode = nextProtoKey(), idxProtos = nextProtoKey();
    const idxPSalt = nextProtoKey(), idxPBias = nextProtoKey(), idxPStride = nextProtoKey(), idxPMod = nextProtoKey(), idxRSync = nextProtoKey();
    const idxPCStride = nextProtoKey();
    const idxDecoyA = nextProtoKey(), idxDecoyB = nextProtoKey();
    const kBias = rng.nextInt(17, 193);

    // Shuffled keys inside runtime constant table v.kTbl
    const kId = {
      opSalt1: nextProtoKey(), opQuadSalt: nextProtoKey(), opSalt2Dyn: nextProtoKey(),
      aSalt1: nextProtoKey(), aQuadSalt: nextProtoKey(), aSalt2Dyn: nextProtoKey(), aRollMul: nextProtoKey(),
      bSalt1: nextProtoKey(), bQuadSalt: nextProtoKey(), bSalt2Dyn: nextProtoKey(), bRollMul: nextProtoKey(),
      cSalt1: nextProtoKey(), cQuadSalt: nextProtoKey(), cSalt2Dyn: nextProtoKey(), cRollMul: nextProtoKey(),
      rollMul: nextProtoKey(), rollAdd: nextProtoKey(),
      strMul: nextProtoKey(), strFbMul: nextProtoKey(), strSeedXor: nextProtoKey(),
      numMul: nextProtoKey(), kBias: nextProtoKey(),
      tagNum: nextProtoKey(), tagStr: nextProtoKey(), tagStrSplit: nextProtoKey(),
      envLit: nextProtoKey(), tblLit: nextProtoKey(), hashLit: nextProtoKey(), rbxWait: nextProtoKey()
    };

    // Jump-safe peephole pass for V10 Superoperators (including conditional-jump fusion)
    function fuseSuperoperators(p) {
      for (const cp of p.protos) fuseSuperoperators(cp);
      const code = p.code;
      if (!code || code.length < 2) return;

      const jumpTargets = new Set();
      const skipTargets = new Set();
      for (let i = 0; i < code.length; i++) {
        const ins = code[i];
        if (ins.op === 'JMP' || ins.op === 'FORPREP' || ins.op === 'FORLOOP') {
          jumpTargets.add(i + 1 + ins.b);
        } else if (ins.op === 'EQ' || ins.op === 'LT' || ins.op === 'LE' || ins.op === 'TEST' || ins.op === 'TFORLOOP') {
          skipTargets.add(i + 1);
          skipTargets.add(i + 2);
        } else if (ins.op === 'LOADBOOL' && ins.c !== 0) {
          skipTargets.add(i + 1);
          skipTargets.add(i + 2);
        }
      }

      const newCode = [];
      const oldToNew = new Array(code.length + 1);
      const fusedMeta = new Map();
      let i = 0;
      while (i < code.length) {
        oldToNew[i] = newCode.length;
        if (i + 1 < code.length) {
          const cur = code[i];
          const nxt = code[i + 1];
          const nextIsJumpTarget = jumpTargets.has(i + 1);
          const nextIsProtected = nextIsJumpTarget || skipTargets.has(i + 1);

          // Conditional-jump fusion: EQ/LT/LE/TEST + JMP (safe whenever JMP is not a jump target itself)
          if (!nextIsJumpTarget && nxt.op === 'JMP') {
            if (cur.op === 'EQ' || cur.op === 'LT' || cur.op === 'LE') {
              const superOp = cur.op === 'EQ' ? 'SUPER_EQ_JMP' : (cur.op === 'LT' ? 'SUPER_LT_JMP' : 'SUPER_LE_JMP');
              const newIdx = newCode.length;
              newCode.push({ op: superOp, a: 0, b: cur.b, c: cur.c });
              fusedMeta.set(newIdx, { kind: 'CMP_JMP', oldIdx: i, flag: cur.a ? 1 : 0, origOff: nxt.b });
              oldToNew[i + 1] = newIdx;
              i += 2;
              continue;
            }
            if (cur.op === 'TEST') {
              const newIdx = newCode.length;
              newCode.push({ op: 'SUPER_TEST_JMP', a: cur.a, b: 0, c: cur.c });
              fusedMeta.set(newIdx, { kind: 'TEST_JMP', oldIdx: i, origOff: nxt.b });
              oldToNew[i + 1] = newIdx;
              i += 2;
              continue;
            }
          }

          if (!nextIsProtected) {
            if (cur.op === 'GETGLOBAL' && nxt.op === 'LOADK' && nxt.a === cur.a + 1) {
              newCode.push({ op: 'SUPER_GETG_LOADK', a: cur.a, b: cur.b, c: nxt.b });
              oldToNew[i + 1] = newCode.length - 1;
              i += 2;
              continue;
            }
            if (cur.op === 'LOADK' && nxt.op === 'RETURN' && nxt.a === cur.a && nxt.b === 2) {
              newCode.push({ op: 'SUPER_LOADK_RET', a: cur.a, b: cur.b, c: 0 });
              oldToNew[i + 1] = newCode.length - 1;
              i += 2;
              continue;
            }
            if (cur.op === 'LOADK' && nxt.op === 'SETGLOBAL' && nxt.a === cur.a) {
              newCode.push({ op: 'SUPER_LOADK_SETG', a: cur.a, b: cur.b, c: nxt.b });
              oldToNew[i + 1] = newCode.length - 1;
              i += 2;
              continue;
            }
            if (cur.op === 'LOADK' && nxt.op === 'ADD' && nxt.a === nxt.b && nxt.c === cur.a && cur.a !== nxt.a) {
              newCode.push({ op: 'SUPER_LOADK_ADD', a: nxt.a, b: cur.a, c: cur.b });
              oldToNew[i + 1] = newCode.length - 1;
              i += 2;
              continue;
            }
            if (cur.op === 'LOADK' && nxt.op === 'SUB' && nxt.a === nxt.b && nxt.c === cur.a && cur.a !== nxt.a) {
              newCode.push({ op: 'SUPER_LOADK_SUB', a: nxt.a, b: cur.a, c: cur.b });
              oldToNew[i + 1] = newCode.length - 1;
              i += 2;
              continue;
            }
            if (cur.op === 'LOADK' && nxt.op === 'CALL' && nxt.b === 2 && cur.a === nxt.a + 1) {
              newCode.push({ op: 'SUPER_LOADK_CALL', a: nxt.a, b: cur.b, c: nxt.c });
              oldToNew[i + 1] = newCode.length - 1;
              i += 2;
              continue;
            }
            if (cur.op === 'MOVE' && nxt.op === 'CALL' && nxt.b === 2 && cur.a === nxt.a + 1) {
              newCode.push({ op: 'SUPER_MOVE_CALL', a: nxt.a, b: cur.b, c: nxt.c });
              oldToNew[i + 1] = newCode.length - 1;
              i += 2;
              continue;
            }
            if (cur.op === 'MOVE' && nxt.op === 'RETURN' && nxt.a === cur.a && nxt.b === 2) {
              newCode.push({ op: 'SUPER_MOVE_RET', a: cur.a, b: cur.b, c: 0 });
              oldToNew[i + 1] = newCode.length - 1;
              i += 2;
              continue;
            }
            if (cur.op === 'NEWTABLE' && nxt.op === 'SETGLOBAL' && nxt.a === cur.a) {
              newCode.push({ op: 'SUPER_NEWT_SETG', a: cur.a, b: nxt.b, c: 0 });
              oldToNew[i + 1] = newCode.length - 1;
              i += 2;
              continue;
            }
          }
        }
        newCode.push(code[i]);
        i++;
      }
      oldToNew[code.length] = newCode.length;

      if (newCode.length !== code.length || fusedMeta.size > 0) {
        for (let oldIdx = 0; oldIdx < code.length; oldIdx++) {
          const ins = code[oldIdx];
          if (ins.op === 'JMP' || ins.op === 'FORPREP' || ins.op === 'FORLOOP') {
            const newIdx = oldToNew[oldIdx];
            if (fusedMeta.has(newIdx)) continue;
            const oldTarget = oldIdx + 1 + ins.b;
            const newTarget = oldTarget >= 0 && oldTarget <= code.length ? oldToNew[oldTarget] : newCode.length;
            newCode[newIdx] = { op: ins.op, a: ins.a, b: newTarget - (newIdx + 1), c: ins.c };
          }
        }
        for (const [newIdx, meta] of fusedMeta.entries()) {
          const oldTarget = meta.oldIdx + 2 + meta.origOff;
          const newTarget = oldTarget >= 0 && oldTarget <= code.length ? oldToNew[oldTarget] : newCode.length;
          const newOff = newTarget - (newIdx + 1);
          if (meta.kind === 'CMP_JMP') {
            newCode[newIdx].a = meta.flag * 16777216 + (newOff + 8388608);
          } else if (meta.kind === 'TEST_JMP') {
            newCode[newIdx].b = newOff;
          }
        }
        p.code = newCode;
      }
    }

    if (opts.superoperators) {
      fuseSuperoperators(rootProto);
    }

    // Polymorphic Opcode Cloning across hot instructions
    const polyMap = {
      CALL: ['CALL', 'CALL_1', 'CALL_2', 'CALL_3'],
      LOADK: ['LOADK', 'LOADK_1', 'LOADK_2'],
      MOVE: ['MOVE', 'MOVE_1'],
      GETGLOBAL: ['GETGLOBAL', 'GETGLOBAL_1'],
      GETTABLE: ['GETTABLE', 'GETTABLE_1'],
      SETTABLE: ['SETTABLE', 'SETTABLE_1'],
      ADD: ['ADD', 'ADD_1'],
      SUB: ['SUB', 'SUB_1'],
      JMP: ['JMP', 'JMP_1'],
      RETURN: ['RETURN', 'RETURN_1']
    };
    function polymorphOps(p) {
      for (const cp of p.protos) polymorphOps(cp);
      for (let i = 0; i < p.code.length; i++) {
        const variants = polyMap[p.code[i].op];
        if (variants) {
          p.code[i].op = variants[rng.nextInt(0, variants.length - 1)];
        }
      }
    }
    polymorphOps(rootProto);

    const bytes = [];
    function writeU8(v) { bytes.push(v & 0xFF); }
    function writeU32(v) {
      v = v >>> 0;
      bytes.push(v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF);
    }
    function writeF64(v) {
      const buf = new ArrayBuffer(8);
      new DataView(buf).setFloat64(0, v, true);
      const u8 = new Uint8Array(buf);
      const nk = rng.nextInt(1, 254);
      bytes.push(nk);
      for (let i = 0; i < 8; i++) bytes.push((u8[i] ^ ((nk + i * numMul) & 0xFF)) & 0xFF);
    }
    function utf8Bytes(s) {
      const enc = [];
      for (let i = 0; i < s.length; i++) {
        let code = s.charCodeAt(i);
        if (code < 0x80) enc.push(code);
        else if (code < 0x800) enc.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F));
        else enc.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
      }
      return enc;
    }
    // V10 S-Box + Non-Linear Rolling Plaintext Feedback String Cipher (stored reversed)
    function writeStrBytes(enc) {
      writeU32(enc.length);
      const k = rng.nextInt(1, 254);
      writeU8(k ^ strSeedXor);
      const out = new Array(enc.length);
      let prev = k;
      for (let j = 0; j < enc.length; j++) {
        const masked = (enc[j] ^ ((prev * strFbMul + k + j * strMul) & 0xFF)) & 0xFF;
        out[j] = sbox[masked];
        prev = enc[j];
      }
      for (let j = enc.length - 1; j >= 0; j--) {
        writeU8(out[j]);
      }
    }
    function writeStr(s) {
      writeStrBytes(utf8Bytes(s));
    }

    const decoyStringPool = [
      'HttpService', 'ReplicatedStorage', 'RemoteEvent', 'CoreGui', 'Players',
      'LocalPlayer', 'Workspace', '__index', '__newindex', '__namecall',
      'AuthToken_v10', 'SessionKey', 'ChecksumMismatch', 'TelemetrySync', 'RunService'
    ];

    const regPrimes = [251, 509, 1021, 2039, 4093, 8191];
    function serializeProto(p) {
      const pOpSalt = rng.nextInt(13, 241);
      const pRegBias = rng.nextInt(31, 499);
      const needMod = Math.max(251, (p.maxStack || 32) + 64);
      let pRegMod = 8191;
      for (const pr of regPrimes) { if (pr >= needMod) { pRegMod = pr; break; } }
      const pRegStride = opts.registerPermutation ? rng.nextInt(3, 247) : 1;
      const pConstStride = rng.nextInt(3, 17) | 1;
      writeU8(p.params);
      writeU8(p.isVararg);
      writeU8(p.maxStack);
      writeU8(pOpSalt);
      writeU32(pRegBias);
      writeU8(pRegStride);
      writeU32(pRegMod);
      writeU8(pConstStride);
      let pOpMap = null;
      if (opts.multiIsa) {
        const nOps = opPerm.length;
        const idxArr = Array.from({ length: nOps }, (_, idx) => idx);
        pOpMap = rng.shuffle(idxArr);
        const pOpInv = new Array(nOps);
        for (let oi = 0; oi < nOps; oi++) pOpInv[pOpMap[oi]] = oi;
        writeU8(nOps);
        for (let oi = 0; oi < nOps; oi++) {
          writeU8((pOpInv[oi] ^ ((pOpSalt + oi * 7) & 0xFF)) & 0xFF);
        }
      }
      writeU32(p.consts.length);
      for (const c of p.consts) {
        if (typeof c === 'number') {
          writeU8(tagNum);
          writeF64(c);
        } else if (typeof c === 'string') {
          const enc = utf8Bytes(c);
          if (opts.constantEncryption && opts.stringSplitting && enc.length >= 6) {
            writeU8(tagStrSplit);
            const shardCount = Math.min(4, Math.max(2, rng.nextInt(2, 4)));
            const shards = [];
            let off = 0;
            for (let si = 0; si < shardCount; si++) {
              const remShards = shardCount - si;
              const remBytes = enc.length - off;
              const take = (si === shardCount - 1) ? remBytes : Math.max(1, Math.floor(remBytes / remShards));
              shards.push(enc.slice(off, off + take));
              off += take;
            }
            writeU8(shards.length);
            for (const sh of shards) writeStrBytes(sh);
          } else {
            writeU8(tagStr);
            writeStrBytes(enc);
          }
        } else {
          writeU8(tagNil);
        }
      }
      // Inject realistic encrypted decoy constants into interleaved non-colliding slots
      const decoyConstCount = opts.junkInjection ? rng.nextInt(2, 4) : 0;
      writeU8(decoyConstCount);
      for (let di = 0; di < decoyConstCount; di++) {
        writeStr(decoyStringPool[rng.nextInt(0, decoyStringPool.length - 1)]);
      }

      writeU32(p.upvals.length);
      for (const u of p.upvals) {
        writeU8(u.isLocal);
        writeU8(u.index);
      }

      // Compute basic-block leaders for Rolling State Opcode + Operand Encryption
      const leaders = new Set();
      const rollSeeds = new Map();
      const rollArr = new Uint8Array(p.code.length);
      if (opts.rollingOpcodes && p.code.length > 0) {
        leaders.add(1);
        for (let i = 0; i < p.code.length; i++) {
          const ins = p.code[i];
          const pc1 = i + 1;
          if (ins.op === 'JMP' || ins.op === 'JMP_1' || ins.op === 'FORPREP') {
            const t = pc1 + 1 + ins.b;
            if (t >= 1 && t <= p.code.length) leaders.add(t);
          } else if (ins.op === 'FORLOOP' || ins.op === 'SUPER_TEST_JMP') {
            const t = pc1 + 1 + ins.b;
            if (t >= 1 && t <= p.code.length) leaders.add(t);
            if (pc1 + 1 <= p.code.length) leaders.add(pc1 + 1);
          } else if (ins.op === 'SUPER_EQ_JMP' || ins.op === 'SUPER_LT_JMP' || ins.op === 'SUPER_LE_JMP') {
            const off = (ins.a % 16777216) - 8388608;
            const t = pc1 + 1 + off;
            if (t >= 1 && t <= p.code.length) leaders.add(t);
            if (pc1 + 1 <= p.code.length) leaders.add(pc1 + 1);
          } else if (ins.op === 'EQ' || ins.op === 'LT' || ins.op === 'LE' || ins.op === 'TEST' || ins.op === 'TFORLOOP') {
            if (pc1 + 1 <= p.code.length) leaders.add(pc1 + 1);
            if (pc1 + 2 <= p.code.length) leaders.add(pc1 + 2);
          } else if (ins.op === 'LOADBOOL' && ins.c !== 0) {
            if (pc1 + 1 <= p.code.length) leaders.add(pc1 + 1);
            if (pc1 + 2 <= p.code.length) leaders.add(pc1 + 2);
          }
        }
        for (const L of leaders) rollSeeds.set(L, rng.nextInt(1, 254));
        let curRoll = 0;
        for (let pc1 = 1; pc1 <= p.code.length; pc1++) {
          if (rollSeeds.has(pc1)) curRoll = rollSeeds.get(pc1);
          rollArr[pc1 - 1] = curRoll;
          const rawOp = pOpMap ? pOpMap[opMap[p.code[pc1 - 1].op]] : opMap[p.code[pc1 - 1].op];
          curRoll = (curRoll * rollMul + rawOp + rollAdd) & 0xFF;
        }
      }
      writeU32(rollSeeds.size);
      for (const [lPc, lSeed] of rollSeeds.entries()) {
        writeU32(lPc);
        writeU8(lSeed);
      }

      writeU32(p.code.length);
      if (opts.vmCompression || isOpal) {
        for (let pc1 = 1; pc1 <= p.code.length; pc1++) {
          const ins = p.code[pc1 - 1];
          const rawOp = pOpMap ? pOpMap[opMap[ins.op]] : opMap[ins.op];
          writeU8(rawOp & 0xFF);
          writeU32(ins.a >>> 0);
          writeU32(ins.b >>> 0);
          writeU32(ins.c >>> 0);
        }
      } else if (opts.wasmCore && typeof opts.wasmCore.encode_proto_instructions_v10 === 'function' && p.code.length > 0) {
        const n = p.code.length;
        const rawOps = new Uint8Array(n);
        const rawA = new Uint32Array(n);
        const rawB = new Uint32Array(n);
        const rawC = new Uint32Array(n);
        for (let i = 0; i < n; i++) {
          const ins = p.code[i];
          rawOps[i] = pOpMap ? pOpMap[opMap[ins.op]] : opMap[ins.op];
          rawA[i] = ins.a >>> 0;
          rawB[i] = ins.b >>> 0;
          rawC[i] = ins.c >>> 0;
        }
        const packed = opts.wasmCore.encode_proto_instructions_v10(
          rawOps, rawA, rawB, rawC, rollArr,
          opSalt1 >>> 0, opQuadSalt >>> 0, opSalt2 >>> 0, pOpSalt >>> 0,
          aSalt1 >>> 0, aQuadSalt >>> 0, aSalt2 >>> 0, aRollMul >>> 0,
          bSalt1 >>> 0, bQuadSalt >>> 0, bSalt2 >>> 0, bRollMul >>> 0,
          cSalt1 >>> 0, cQuadSalt >>> 0, cSalt2 >>> 0, cRollMul >>> 0
        );
        for (let i = 0; i < packed.length; i++) bytes.push(packed[i]);
      } else {
        for (let pc1 = 1; pc1 <= p.code.length; pc1++) {
          const ins = p.code[pc1 - 1];
          const rawOp = pOpMap ? pOpMap[opMap[ins.op]] : opMap[ins.op];
          const pcMod = pc1 % 251;
          const pcSq = pcMod * pcMod;
          const rVal = rollArr[pc1 - 1];
          const maskedOp = (rawOp ^ ((pc1 * opSalt1 + pcSq * opQuadSalt + opSalt2 + pOpSalt + rVal) & 0xFF)) & 0xFF;
          const encA = ((ins.a >>> 0) + ((pc1 * aSalt1 + pcSq * aQuadSalt + aSalt2 + rVal * aRollMul) >>> 0)) >>> 0;
          const encB = ((ins.b >>> 0) + ((pc1 * bSalt1 + pcSq * bQuadSalt + bSalt2 + rVal * bRollMul) >>> 0)) >>> 0;
          const encC = ((ins.c >>> 0) + ((pc1 * cSalt1 + pcSq * cQuadSalt + cSalt2 + rVal * cRollMul) >>> 0)) >>> 0;
          writeU8(maskedOp);
          writeU32(encA);
          writeU32(encB);
          writeU32(encC);
        }
      }
      writeU32(p.protos.length);
      for (const cp of p.protos) serializeProto(cp);
    }

    serializeProto(rootProto);

    let didCompress = false;
    if (opts.vmCompression) {
      // Hash-indexed LZ77 bytecode stream compression (1-byte mode prefix: 0x00=raw, 0x01=LZ77)
      const inLen = bytes.length;
      const comp = [1];
      const head = new Int32Array(65536).fill(-1);
      const litBuf = [];
      const flushLit = () => {
        let off = 0;
        while (off < litBuf.length) {
          const chunk = Math.min(128, litBuf.length - off);
          comp.push(chunk - 1);
          for (let j = 0; j < chunk; j++) comp.push(litBuf[off + j]);
          off += chunk;
        }
        litBuf.length = 0;
      };
      let ip = 0;
      while (ip < inLen) {
        let bestLen = 0;
        let bestDist = 0;
        if (ip + 2 < inLen) {
          const h = ((bytes[ip] << 8) ^ (bytes[ip + 1] << 4) ^ bytes[ip + 2]) & 0xFFFF;
          const prev = head[h];
          head[h] = ip;
          if (prev >= 0) {
            const dist = ip - prev;
            if (dist >= 1 && dist <= 4095) {
              const maxLen = Math.min(130, inLen - ip);
              let mLen = 0;
              while (mLen < maxLen && bytes[prev + mLen] === bytes[ip + mLen]) mLen++;
              if (mLen >= 3) {
                bestLen = mLen;
                bestDist = dist;
              }
            }
          }
        }
        if (bestLen >= 3) {
          if (litBuf.length > 0) flushLit();
          comp.push(128 + (bestLen - 3));
          comp.push(bestDist & 0xFF);
          comp.push((bestDist >>> 8) & 0xFF);
          // Index intermediate positions for stronger compression
          const endPos = Math.min(ip + bestLen, inLen - 2);
          for (let k = ip + 1; k < endPos; k++) {
            const kh = ((bytes[k] << 8) ^ (bytes[k + 1] << 4) ^ bytes[k + 2]) & 0xFFFF;
            head[kh] = k;
          }
          ip += bestLen;
        } else {
          litBuf.push(bytes[ip]);
          if (litBuf.length === 128) flushLit();
          ip++;
        }
      }
      if (litBuf.length > 0) flushLit();
      if (comp.length + 512 < inLen) {
        didCompress = true;
        bytes.length = 0;
        for (let ci = 0; ci < comp.length; ci++) bytes.push(comp[ci]);
      }
    }

    const masterKey = rng.nextInt(10000, 1048575);
    let checksum = chkInit & 0xFFFFF;
    let encBytes;

    if (!isInnerFast && opts.wasmCore && typeof opts.wasmCore.encrypt_vm_payload === 'function') {
      const res = opts.wasmCore.encrypt_vm_payload(
        new Uint8Array(bytes),
        new Uint8Array(sbox),
        masterKey >>> 0,
        lcgA >>> 0,
        lcgC >>> 0,
        streamMul >>> 0,
        feistelKey1 >>> 0,
        feistelKey2 >>> 0,
        chkInit >>> 0,
        chkPrime >>> 0
      );
      const n = bytes.length;
      encBytes = res.slice(0, n);
      checksum = (res[n] | (res[n + 1] << 8) | (res[n + 2] << 16) | (res[n + 3] << 24)) >>> 0;
    } else {
      if (isInnerFast) {
        encBytes = new Uint8Array(bytes);
      } else {
        for (let i = 0; i < bytes.length; i++) {
          checksum = (checksum ^ bytes[i]) & 0xFFFFF;
          checksum = (checksum * chkPrime) & 0xFFFFF;
        }
        encBytes = new Uint8Array(bytes.length);
        let ks = masterKey;
        for (let i = 0; i < bytes.length; i++) {
          ks = (ks * lcgA + lcgC) & 0xFFFFF;
          const mask = ((ks >>> 12) ^ (i * streamMul)) & 0xFF;
          encBytes[i] = (bytes[i] ^ mask) & 0xFF;
        }
        for (let i = 0; i < encBytes.length; i++) {
          encBytes[i] = sbox[encBytes[i]];
        }
      }
      if (!isInnerFast) {
        for (let i = 1; i < encBytes.length; i++) {
          encBytes[i] = (encBytes[i] ^ ((encBytes[i - 1] + feistelKey1) & 0xFF)) & 0xFF;
        }
        for (let i = encBytes.length - 2; i >= 0; i--) {
          encBytes[i] = (encBytes[i] ^ ((encBytes[i + 1] + feistelKey2) & 0xFF)) & 0xFF;
        }
      }
    }

    // V8/V10 Round 4 (Rolling Non-Linear Byte Feedback) + Round 5 (Affine Bijective Permutation)
    function gcdInt(a, b) { while (b !== 0) { const t = b; b = a % b; a = t; } return a; }
    const encN = encBytes.length;
    let permA = encN > 2 ? (rng.nextInt(3, 251) | 1) : 1;
    if (encN > 2) {
      let guard = 0;
      while ((permA % encN === 0 || gcdInt(permA, encN) !== 1) && guard < 512) { permA += 2; guard++; }
      if (gcdInt(permA, encN) !== 1) permA = 1;
    }
    const permB = encN > 1 ? rng.nextInt(1, encN - 1) : 0;
    if (isInnerFast) { /* wrapped by Stage 2 full 6-layer crypto */ } else if (opts.wasmCore && typeof opts.wasmCore.apply_v8_crypto_layers === 'function') {
      encBytes = opts.wasmCore.apply_v8_crypto_layers(encBytes, fbMul >>> 0, fbAdd >>> 0, permA >>> 0, permB >>> 0);
    } else if (encN > 0) {
      for (let i = 1; i < encN; i++) {
        encBytes[i] = (encBytes[i] ^ ((encBytes[i - 1] * fbMul + fbAdd) & 0xFF)) & 0xFF;
      }
      const permOut = new Uint8Array(encN);
      for (let i = 0; i < encN; i++) {
        permOut[(i * permA + permB) % encN] = encBytes[i];
      }
      encBytes = permOut;
    }

    const baseChars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_~'.split('');
    const alpha = rng.shuffle(baseChars).join('');
    let payload = '';
    if (opts.wasmCore && typeof opts.wasmCore.base64_encode_custom === 'function') {
      const alphaBytes = new Uint8Array(alpha.length);
      for (let i = 0; i < alpha.length; i++) alphaBytes[i] = alpha.charCodeAt(i);
      payload = opts.wasmCore.base64_encode_custom(encBytes, alphaBytes);
    } else {
      for (let i = 0; i < encBytes.length; i += 3) {
        const b0 = encBytes[i];
        const b1 = i + 1 < encBytes.length ? encBytes[i + 1] : 0;
        const b2 = i + 2 < encBytes.length ? encBytes[i + 2] : 0;
        const n = (b0 << 16) | (b1 << 8) | b2;
        payload += alpha[(n >>> 18) & 63] + alpha[(n >>> 12) & 63] + alpha[(n >>> 6) & 63] + alpha[n & 63];
      }
    }
    const padLen = (3 - (encBytes.length % 3)) % 3;

    // Interleave real payload chunks with decoy chunks
    const chunkCount = Math.min(10, Math.max(4, Math.floor(payload.length / 32)));
    const chunkSize = Math.ceil(payload.length / chunkCount);
    const realChunks = [];
    for (let i = 0; i < payload.length; i += chunkSize) {
      realChunks.push(payload.slice(i, i + chunkSize));
    }
    const chunkPool = [];
    const realIndices = [];
    for (let i = 0; i < realChunks.length; i++) {
      if (opts.junkInjection && rng.nextInt(0, 1) === 0) {
        let decoy = '';
        const dLen = rng.nextInt(16, 44);
        for (let k = 0; k < dLen; k++) decoy += alpha[rng.nextInt(0, 63)];
        chunkPool.push(decoy);
      }
      realIndices.push(chunkPool.length + 1);
      chunkPool.push(realChunks[i]);
    }

    // Stealthy Tamper Message: embedded inside noise-padded arrays with stride + quadratic cipher
    const trapMsg = opts.tamperMessage;
    const trapBytes = typeof TextEncoder !== 'undefined'
      ? Array.from(new TextEncoder().encode(trapMsg))
      : Array.from(trapMsg, ch => ch.charCodeAt(0) & 0xFF);
    const trapKey = rng.nextInt(17, 241);
    const trapMul = rng.nextInt(3, 19);
    const trapQuad = rng.nextInt(1, 11);
    const trapStride = rng.nextInt(2, 4);
    const trapOff = rng.nextInt(1, 5);
    const trapPool = [];
    const trapTotalLen = trapOff + trapBytes.length * trapStride + rng.nextInt(2, 6);
    for (let i = 0; i < trapTotalLen; i++) trapPool.push(rng.nextInt(0, 255));
    for (let i = 0; i < trapBytes.length; i++) {
      trapPool[trapOff + i * trapStride] = (trapBytes[i] ^ ((trapKey + i * trapMul + i * i * trapQuad) & 0xFF)) & 0xFF;
    }

    const outerTrapKey = rng.nextInt(19, 239);
    const outerTrapMul = rng.nextInt(5, 23);
    const outerTrapQuad = rng.nextInt(1, 13);
    const outerTrapMode = rng.nextInt(0, 2);
    const outerTrapStride = rng.nextInt(2, 4);
    const outerTrapOff = rng.nextInt(1, 5);
    const outerTrapPool = [];
    const outerTotalLen = outerTrapOff + trapBytes.length * outerTrapStride + rng.nextInt(3, 7);
    for (let i = 0; i < outerTotalLen; i++) outerTrapPool.push(rng.nextInt(0, 255));
    for (let i = 0; i < trapBytes.length; i++) {
      const k = (outerTrapKey + i * outerTrapMul + (i * i) * outerTrapQuad) & 0xFF;
      let encV;
      if (outerTrapMode === 0) encV = (trapBytes[i] + k) & 0xFF;
      else if (outerTrapMode === 1) encV = (trapBytes[i] - k + 256) & 0xFF;
      else encV = (k - trapBytes[i] + 256) & 0xFF;
      outerTrapPool[outerTrapOff + i * outerTrapStride] = encV;
    }

    // Encode invSbox as masked numeric array (ZERO 512-hex string literal!) + forensic decoy S-Box
    const sboxStep = rng.nextInt(3, 17) | 1;
    const invSboxEnc = [];
    for (let i = 0; i < 256; i++) {
      invSboxEnc.push((invSbox[i] ^ ((sboxMask + i * sboxStep) & 0xFF)) & 0xFF);
    }
    // Encode alpha as masked numeric array (ZERO 64-char Base64 alphabet literal!)
    const alphaKey = rng.nextInt(19, 237);
    const alphaMul = rng.nextInt(3, 23);
    const alphaEnc = [];
    for (let i = 0; i < 64; i++) {
      alphaEnc.push((alpha.charCodeAt(i) ^ ((alphaKey + i * alphaMul) & 0xFF)) & 0xFF);
    }
    const decoySboxStr = encodeForensicDecoySbox(rng, opts.forensicId);

    const opSaltVarVal = rng.nextInt(17, 99);
    const tamperOkVal = rng.nextInt(10001, 89999);

    // V10 Scattered Incremental VM Integrity Hash (NO vmMat plaintext key dump!)
    let vmHash = 0x5A5A5;
    function hashStrIntoVm(str) {
      for (let i = 0; i < str.length; i++) {
        vmHash = (vmHash ^ (str.charCodeAt(i) & 0xFF)) & 0xFFFFF;
        vmHash = (vmHash * chkPrime) & 0xFFFFF;
      }
    }
    function hashNumIntoVm(num) {
      vmHash = (vmHash ^ (num & 0xFF)) & 0xFFFFF;
      vmHash = (vmHash * chkPrime) & 0xFFFFF;
    }
    hashStrIntoVm(alpha);
    hashStrIntoVm(decoySboxStr);
    for (let i = 0; i < 256; i++) hashNumIntoVm(invSboxEnc[i]);
    if (!isInnerFast) { for (const ch of chunkPool) hashStrIntoVm(ch); }
    for (const ri of realIndices) hashNumIntoVm(ri);
    hashNumIntoVm(opSaltVarVal);
    hashNumIntoVm(tamperOkVal & 0xFF);

    // Bind masterKey, S-Box mask, AND ALL FOUR instruction salts (op, A, B, C) to vmHash + checksum + rtSig!
    const spyExpected = opts.antiSpy ? 168 : 0;
    const masterKeyBound = (masterKey ^ (vmHash & 0xFFFFF)) & 0xFFFFF;
    const sboxMaskBound = (sboxMask ^ (vmHash & 0xFF)) & 0xFF;
    const opSalt2Bound = (opSalt2 ^ (checksum & 0xFF) ^ ((vmHash >>> 8) & 0xFF) ^ spyExpected) & 0xFF;
    const aSalt2Bound = (aSalt2 ^ (vmHash & 0xFFFF)) >>> 0;
    const bSalt2Bound = (bSalt2 ^ (checksum & 0xFFFF)) >>> 0;
    const cSalt2Bound = (cSalt2 ^ ((vmHash ^ checksum) & 0xFFFF)) >>> 0;

    // Complete identifier mangler
    const usedIds = new Set();
    let idCounter = 0;
    function g() {
      let name;
      const pfx = opts.varPrefix ? (opts.varPrefix + '_') : '';
      const len = opts.varLength;
      do {
        idCounter++;
        if (opts.identStyle === 'lIlI') {
          const chars = ['l', 'I', '1'];
          let s = rng.nextInt(0, 1) ? 'l' : 'I';
          for (let k = 0; k < len; k++) s += chars[rng.nextInt(0, 2)];
          name = pfx + s;
        } else if (opts.identStyle === 'hex') {
          const hexLen = Math.max(4, Math.min(8, len));
          name = (pfx ? pfx + '0x' : '_0x') + (rng.nextU32().toString(16).padStart(hexLen, '0').slice(0, hexLen));
        } else if (opts.identStyle === 'underscore') {
          const alnum = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
          let s = '_'.repeat(Math.max(2, Math.min(5, Math.floor(len / 2))));
          for (let k = 0; k < Math.max(3, len - 2); k++) s += alnum[rng.nextInt(0, alnum.length - 1)];
          name = pfx + s;
        } else if (opts.identStyle === 'random') {
          const alphaC = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
          const alnum = alphaC + '0123456789_';
          let s = alphaC[rng.nextInt(0, alphaC.length - 1)];
          for (let k = 0; k < len - 1; k++) s += alnum[rng.nextInt(0, alnum.length - 1)];
          name = pfx + s;
        } else {
          name = (pfx || '_') + idCounter.toString(36);
        }
      } while (usedIds.has(name) || KEYWORDS.has(name));
      usedIds.add(name);
      return name;
    }

    const v = {};
    const symList = [
      'bitRef', 'band', 'bxor', 'lshift', 'rshift',
      'bx', 'by', 'br', 'bp', 'ba', 'bb', 'bn',
      'floor', 'sbyte', 'schar', 'tconcat', 'select', 'unpack', 'type', 'getmetatable', 'tonumber', 'ssub', 'printFn', 'pcallFn', 'packFn', 'env',
      'chunkTbl', 'idxTbl', 'payloadBuf', 'payload', 'alpha', 'alphaMap', 'raw', 'pad', 'state', 'key', 'chk',
      'sboxRaw', 'invSboxTbl', 'vmChk', 'hStep', 'hArg', 'trapTbl', 'trapFn', 'kTbl', 'strCache', 'execOk', 'execRes',
      'plen', 'c1', 'c2', 'c3', 'c4', 'cn', 'cm', 'cv', 'tamperFlag',
      'pos', 'ru8', 'ru32', 'rf64', 'rstr', 'rproto', 'root', 'decStr',
      'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'sign', 'exp', 'mant', 'fv', 'sl', 'sk', 'st',
      'p_np', 'p_va', 'p_ms', 'p_nc', 'p_cs', 'p_ct', 'p_nu', 'p_us', 'p_ni', 'p_cd', 'p_npr', 'p_ps', 'p_res', 'p_it',
      'readUp', 'writeUp', 'uArg', 'uVal',
      'exec', 'proto', 'upvals', 'R', 'args', 'narg', 'np', 'consts', 'code', 'protos', 'pc', 'top', 'openUp', 'closeUp',
      'cFrom', 'ck', 'cu', 'ins', 'op', 'a', 'b', 'c', 'i',
      't1', 't2', 't3', 't4', 't5', 't6', 'opSaltVar', 'pSalt', 'pBias', 'rtSig', 'p_psalt', 'p_pbias', 'outerOk', 'outerRes', 'outerEnv', 'outerT', 'outerR', 'outerI', 'decKey', 'dkT', 'dkK', 'dkR', 'dkI', 'decoySbox', 'permTmp', 'numK', 'pcMod', 'pairsFn', 'dbgTbl', 'dbgInfo', 'chkFns', 'chkRef', 'chkOk', 'chkInfo', 'outerA', 'outerB', 'pStride', 'pMod', 'p_pstride', 'p_pmod', 'p_cstride', 'pCStride', 'p_ndc', 'p_rs', 'p_rn', 'p_rk', 'rSync', 'roll', 'rsVal', 'rmFn', 'rmArg', 'S', 'sp', 'osTbl', 'clkFn', 't0', 'gmRef', 'pidVal', 'shN', 'shT', 'shI', 'charLut', 'sOut', 'sF', 'lnOk', 'lnInf', 'sPrev', 'sByte', 'joinTree', 'jtA', 'jtN', 'jtK', 'jtI', 'alphaT', 'alphaBuf', 'dbgLuau', 'setmt', 'envSnap', 'envProxy', 'envKey', 'envVal', 'snapKeys'
    ];
    for (const s of symList) v[s] = g();

    function obfNum(num) {
      const style = rng.nextInt(0, opts.mbaNumbers ? 4 : 2);
      if (style === 0) {
        const k1 = rng.nextInt(23, 991);
        const k2 = rng.nextInt(11, 499);
        return `(${num + k1 - k2}-${k1}+${k2})`;
      } else if (style === 1 && num >= 0 && num < 65535) {
        const k = rng.nextInt(100, 4095);
        return `${v.bxor}(${num ^ k},${k})`;
      } else if (style === 3 && num >= 0 && num < 65535) {
        const k = rng.nextInt(37, 4091);
        return `(${v.bxor}(${num},${k})+2*${v.band}(${num},${k})-${k})`;
      } else if (style === 4 && num >= 0 && num < 65535) {
        const k1 = rng.nextInt(17, 1021);
        const k2 = rng.nextInt(13, 509);
        return `(${v.bxor}(${num + k2},${k1})+2*${v.band}(${num + k2},${k1})-${k1 + k2})`;
      } else {
        const k = rng.nextInt(19, 997);
        return `(${num - k}+${k})`;
      }
    }

    function opaqueTrue() {
      const n = rng.nextInt(13, 97);
      const kind = rng.nextInt(0, 2);
      if (kind === 0) return `(((${v.opSaltVar}*${v.opSaltVar}+${v.opSaltVar})%2)==0)`;
      if (kind === 1) return `(((${n}*${n}+${n})%2)==0)`;
      return `(((${n}*${n}+1)>0))`;
    }

    const kRef = (name) => `${v.kTbl}[${kId[name]}]`;

    const strMarker = rng.nextInt(100000, 999999);
    const strSplitMarker = strMarker + rng.nextInt(1000, 9999);
    const getConstExpr = (idxExpr) => opts.constantEncryption
      ? `${v.decStr}(${v.consts},(${idxExpr})*${v.pCStride}+${kRef('kBias')})`
      : `${v.consts}[(${idxExpr})*${v.pCStride}+${kRef('kBias')}]`;

    // Register slot expression (Inlined Affine Bijective Permutation: zero call overhead!)
    const regSlot = (expr) => opts.registerPermutation
      ? `(((${expr})*${v.pStride}+${v.pBias})%${v.pMod})`
      : `(${expr})+${v.pBias}`;
    const R = (expr) => `${v.R}[${regSlot(expr)}]`;
    const isStackVm = opts.vmArch === 'stack';

    // Stack-VM helpers (explicit operand evaluation stack S, sp)
    const sBin = (opSym) => isStackVm
      ? `${v.sp}=${v.sp}+1;${v.S}[${v.sp}]=${R(v.b)};${v.sp}=${v.sp}+1;${v.S}[${v.sp}]=${R(v.c)};local ${v.t1}=${v.S}[${v.sp}];${v.S}[${v.sp}]=nil;${v.sp}=${v.sp}-1;local ${v.t2}=${v.S}[${v.sp}];${v.S}[${v.sp}]=${v.t2}${opSym}${v.t1};${R(v.a)}=${v.S}[${v.sp}];${v.S}[${v.sp}]=nil;${v.sp}=${v.sp}-1`
      : `${R(v.a)}=${R(v.b)}${opSym}${R(v.c)}`;

    const cmpJmpHandler = (cmpOp) =>
      `local ${v.t1}=${v.floor}(${v.a}/16777216);local ${v.t2}=(${v.a}%16777216)-8388608;if((${R(v.b)}${cmpOp}${R(v.c)})==(${v.t1}~=0))then ${v.pc}=${v.pc}+${v.t2} end`;

    // Randomized decKey cipher (ADD / SUB / XOR + quadratic salt)
    function decEsc(str) {
      let out = '';
      for (let i = 0; i < str.length; i++) out += '\\' + str.charCodeAt(i);
      return '"' + out + '"';
    }
    const dkMul = rng.nextInt(5, 29);
    const dkQuad = rng.nextInt(1, 11);
    const dkMode = rng.nextInt(0, 2); // 0: add, 1: sub, 2: sub-rev
    function encApiKey(str) {
      const k = rng.nextInt(17, 239);
      const arr = [];
      for (let i = 0; i < str.length; i++) {
        const s = (k + i * dkMul + i * i * dkQuad) & 0xFF;
        const ch = str.charCodeAt(i) & 0xFF;
        if (dkMode === 0) arr.push((ch + s) & 0xFF);
        else if (dkMode === 1) arr.push((ch - s + 256) & 0xFF);
        else arr.push((s - ch + 256) & 0xFF);
      }
      return `${v.decKey}({${arr.join(',')}},${k})`;
    }
    const decKeyExpr = dkMode === 0
      ? `(${v.dkT}[${v.dkI}]-(${v.dkK}+(${v.dkI}-1)*${dkMul}+(${v.dkI}-1)*(${v.dkI}-1)*${dkQuad}))%256`
      : dkMode === 1
        ? `(${v.dkT}[${v.dkI}]+(${v.dkK}+(${v.dkI}-1)*${dkMul}+(${v.dkI}-1)*(${v.dkI}-1)*${dkQuad}))%256`
        : `((${v.dkK}+(${v.dkI}-1)*${dkMul}+(${v.dkI}-1)*(${v.dkI}-1)*${dkQuad})-${v.dkT}[${v.dkI}])%256`;

    const opHandlers = {
      LOADK: isStackVm
        ? `${v.sp}=${v.sp}+1;${v.S}[${v.sp}]=${getConstExpr(`${v.b}+1`)};${R(v.a)}=${v.S}[${v.sp}];${v.S}[${v.sp}]=nil;${v.sp}=${v.sp}-1`
        : `${R(v.a)}=${getConstExpr(`${v.b}+1`)}`,
      LOADK_1: `local ${v.t1}=${getConstExpr(`${v.b}+1`)};${R(v.a)}=${v.t1}`,
      LOADK_2: `if ${opaqueTrue()} then ${R(v.a)}=${getConstExpr(`${v.b}+1`)} else ${R(v.a)}=nil end`,
      LOADNIL: `for ${v.i}=${v.a},${v.b} do ${R(v.i)}=nil end`,
      LOADBOOL: `${R(v.a)}=(${v.b}~=0);if ${v.c}~=0 then ${v.pc}=${v.pc}+1 end`,
      MOVE: isStackVm
        ? `${v.sp}=${v.sp}+1;${v.S}[${v.sp}]=${R(v.b)};${R(v.a)}=${v.S}[${v.sp}];${v.S}[${v.sp}]=nil;${v.sp}=${v.sp}-1`
        : `${R(v.a)}=${R(v.b)}`,
      MOVE_1: `local ${v.t1}=${R(v.b)};${R(v.a)}=${v.t1}`,
      GETGLOBAL: `local ${v.t1}=${getConstExpr(`${v.b}+1`)};${R(v.a)}=(${v.t1}==${kRef('envLit')})and ${v.env} or ${v.env}[${v.t1}]`,
      GETGLOBAL_1: `local ${v.t1}=${getConstExpr(`${v.b}+1`)};if ${v.t1}==${kRef('envLit')} then ${R(v.a)}=${v.env} else ${R(v.a)}=${v.env}[${v.t1}] end`,
      SETGLOBAL: `${v.env}[${getConstExpr(`${v.b}+1`)}]=${R(v.a)}`,
      GETUPVAL: `${R(v.a)}=${v.readUp}(${v.upvals}[${v.b}+1])`,
      SETUPVAL: `${v.writeUp}(${v.upvals}[${v.b}+1],${R(v.a)})`,
      CLOSE: `${v.closeUp}(${v.a})`,
      NEWTABLE: `${R(v.a)}={}`,
      GETTABLE: isStackVm
        ? `${v.sp}=${v.sp}+1;${v.S}[${v.sp}]=${R(v.b)};${v.sp}=${v.sp}+1;${v.S}[${v.sp}]=${R(v.c)};local ${v.t1}=${v.S}[${v.sp}];${v.S}[${v.sp}]=nil;${v.sp}=${v.sp}-1;${R(v.a)}=${v.S}[${v.sp}][${v.t1}];${v.S}[${v.sp}]=nil;${v.sp}=${v.sp}-1`
        : `${R(v.a)}=${R(v.b)}[${R(v.c)}]`,
      GETTABLE_1: `local ${v.t1},${v.t2}=${R(v.b)},${R(v.c)};${R(v.a)}=${v.t1}[${v.t2}]`,
      SETTABLE: `${R(v.a)}[${R(v.b)}]=${R(v.c)}`,
      SETTABLE_1: `local ${v.t1}=${R(v.a)};local ${v.t2}=${R(v.b)};${v.t1}[${v.t2}]=${R(v.c)}`,
      SETLIST: `local ${v.t1}=${R(v.a)};local ${v.t2}=${v.b}==0 and(${v.top}-${v.a})or ${v.b};for ${v.i}=1,${v.t2} do ${v.t1}[${v.c}+${v.i}]=${R(`${v.a}+${v.i}`)} end`,
      SELF: `${R(`${v.a}+1`)}=${R(v.b)};${R(v.a)}=${R(v.b)}[${R(v.c)}]`,
      ADD: sBin('+'),
      ADD_1: `local ${v.t1},${v.t2}=${R(v.b)},${R(v.c)};${R(v.a)}=${v.t1}+${v.t2}`,
      SUB: sBin('-'),
      SUB_1: `local ${v.t1},${v.t2}=${R(v.b)},${R(v.c)};${R(v.a)}=${v.t1}-${v.t2}`,
      MUL: sBin('*'),
      DIV: sBin('/'),
      IDIV: isStackVm
        ? `${v.sp}=${v.sp}+1;${v.S}[${v.sp}]=${R(v.b)};${v.sp}=${v.sp}+1;${v.S}[${v.sp}]=${R(v.c)};local ${v.t1}=${v.S}[${v.sp}];${v.S}[${v.sp}]=nil;${v.sp}=${v.sp}-1;${R(v.a)}=${v.floor}(${v.S}[${v.sp}]/${v.t1});${v.S}[${v.sp}]=nil;${v.sp}=${v.sp}-1`
        : `${R(v.a)}=${v.floor}(${R(v.b)}/${R(v.c)})`,
      MOD: sBin('%'),
      POW: sBin('^'),
      CONCAT: `local ${v.t1}=${R(v.b)};for ${v.i}=${v.b}+1,${v.c} do ${v.t1}=${v.t1}..${R(v.i)} end;${R(v.a)}=${v.t1}`,
      UNM: `${R(v.a)}=-${R(v.b)}`,
      NOT: `${R(v.a)}=not ${R(v.b)}`,
      LEN: `${R(v.a)}=#${R(v.b)}`,
      JMP: `${v.pc}=${v.pc}+${v.b}`,
      JMP_1: `if ${opaqueTrue()} then ${v.pc}=${v.pc}+${v.b} end`,
      EQ: `if((${R(v.b)}==${R(v.c)})~=(${v.a}~=0))then ${v.pc}=${v.pc}+1 end`,
      LT: `if((${R(v.b)}<${R(v.c)})~=(${v.a}~=0))then ${v.pc}=${v.pc}+1 end`,
      LE: `if((${R(v.b)}<=${R(v.c)})~=(${v.a}~=0))then ${v.pc}=${v.pc}+1 end`,
      TEST: `if(not ${R(v.a)})==(${v.c}~=0)then ${v.pc}=${v.pc}+1 end`,
      CALL: (function() {
        const varInvoke = opts.registerPermutation
          ? `local ${v.t4}={};for ${v.i}=1,${v.t1} do ${v.t4}[${v.i}]=${R(`${v.a}+${v.i}`)} end;${v.t2},${v.t3}=${v.packFn}(${v.sF}(${v.unpack}(${v.t4},1,${v.t1})))`
          : `${v.t2},${v.t3}=${v.packFn}(${v.sF}(${v.unpack}(${v.R},${v.a}+1+${v.pBias},${v.a}+${v.t1}+${v.pBias})))`;
        return `local ${v.sF}=${R(v.a)};local ${v.t1}=${v.b}==0 and(${v.top}-${v.a})or(${v.b}-1);local ${v.t2},${v.t3};` +
          `if ${v.t1}==0 then ${v.t2},${v.t3}=${v.packFn}(${v.sF}()) elseif ${v.t1}==1 then ${v.t2},${v.t3}=${v.packFn}(${v.sF}(${R(`${v.a}+1`)})) elseif ${v.t1}==2 then ${v.t2},${v.t3}=${v.packFn}(${v.sF}(${R(`${v.a}+1`)},${R(`${v.a}+2`)})) else ${varInvoke} end;` +
          `if ${v.c}==0 then for ${v.i}=1,${v.t3} do ${R(`${v.a}+${v.i}-1`)}=${v.t2}[${v.i}] end;${v.top}=${v.a}+${v.t3}-1 else for ${v.i}=1,${v.c}-1 do ${R(`${v.a}+${v.i}-1`)}=${v.t2}[${v.i}] end end`;
      })(),
      CALL_1: (function() {
        const varInvoke = opts.registerPermutation
          ? `local ${v.t4}={};for ${v.i}=1,${v.t1} do ${v.t4}[${v.i}]=${R(`${v.a}+${v.i}`)} end;${v.t2},${v.t3}=${v.packFn}(${v.sF}(${v.unpack}(${v.t4},1,${v.t1})))`
          : `${v.t2},${v.t3}=${v.packFn}(${v.sF}(${v.unpack}(${v.R},${v.a}+1+${v.pBias},${v.a}+${v.t1}+${v.pBias})))`;
        return `local ${v.sF}=${R(v.a)};local ${v.t1}=${v.b}==0 and(${v.top}-${v.a})or(${v.b}-1);` +
          `if ${v.c}==1 then if ${v.t1}==1 then ${v.sF}(${R(`${v.a}+1`)}) elseif ${v.t1}==0 then ${v.sF}() elseif ${v.t1}==2 then ${v.sF}(${R(`${v.a}+1`)},${R(`${v.a}+2`)}) else local ${v.t4}={};for ${v.i}=1,${v.t1} do ${v.t4}[${v.i}]=${R(`${v.a}+${v.i}`)} end;${v.sF}(${v.unpack}(${v.t4},1,${v.t1})) end ` +
          `else local ${v.t2},${v.t3};if ${v.t1}==1 then ${v.t2},${v.t3}=${v.packFn}(${v.sF}(${R(`${v.a}+1`)})) elseif ${v.t1}==0 then ${v.t2},${v.t3}=${v.packFn}(${v.sF}()) else ${varInvoke} end;` +
          `if ${v.c}==0 then for ${v.i}=1,${v.t3} do ${R(`${v.a}+${v.i}-1`)}=${v.t2}[${v.i}] end;${v.top}=${v.a}+${v.t3}-1 else for ${v.i}=1,${v.c}-1 do ${R(`${v.a}+${v.i}-1`)}=${v.t2}[${v.i}] end end end`;
      })(),
      CALL_2: (function() {
        const varInvoke = opts.registerPermutation
          ? `local ${v.t4}={};for ${v.i}=1,${v.t1} do ${v.t4}[${v.i}]=${R(`${v.a}+${v.i}`)} end;${v.t2},${v.t3}=${v.packFn}(${v.sF}(${v.unpack}(${v.t4},1,${v.t1})))`
          : `${v.t2},${v.t3}=${v.packFn}(${v.sF}(${v.unpack}(${v.R},${v.a}+1+${v.pBias},${v.a}+${v.t1}+${v.pBias})))`;
        return `local ${v.sF}=${R(v.a)};local ${v.t1}=${v.b}==0 and(${v.top}-${v.a})or(${v.b}-1);` +
          `if ${v.c}==2 and ${v.t1}==1 then ${R(v.a)}=${v.sF}(${R(`${v.a}+1`)}) elseif ${v.c}==2 and ${v.t1}==2 then ${R(v.a)}=${v.sF}(${R(`${v.a}+1`)},${R(`${v.a}+2`)}) elseif ${v.c}==2 and ${v.t1}==0 then ${R(v.a)}=${v.sF}() ` +
          `else local ${v.t2},${v.t3};${varInvoke};if ${v.c}==0 then for ${v.i}=1,${v.t3} do ${R(`${v.a}+${v.i}-1`)}=${v.t2}[${v.i}] end;${v.top}=${v.a}+${v.t3}-1 else for ${v.i}=1,${v.c}-1 do ${R(`${v.a}+${v.i}-1`)}=${v.t2}[${v.i}] end end end`;
      })(),
      CALL_3: (function() {
        const varInvoke = opts.registerPermutation
          ? `local ${v.t4}={};for ${v.i}=1,${v.t1} do ${v.t4}[${v.i}]=${R(`${v.a}+${v.i}`)} end;${v.t2},${v.t3}=${v.packFn}(${v.sF}(${v.unpack}(${v.t4},1,${v.t1})))`
          : `${v.t2},${v.t3}=${v.packFn}(${v.sF}(${v.unpack}(${v.R},${v.a}+1+${v.pBias},${v.a}+${v.t1}+${v.pBias})))`;
        return `local ${v.sF}=${R(v.a)};local ${v.t1}=${v.b}==0 and(${v.top}-${v.a})or(${v.b}-1);` +
          `if ${v.c}==1 and ${v.t1}==1 then ${v.sF}(${R(`${v.a}+1`)}) elseif ${v.c}==1 and ${v.t1}==2 then ${v.sF}(${R(`${v.a}+1`)},${R(`${v.a}+2`)}) ` +
          `else local ${v.t2},${v.t3};if ${v.t1}==2 then ${v.t2},${v.t3}=${v.packFn}(${v.sF}(${R(`${v.a}+1`)},${R(`${v.a}+2`)})) elseif ${v.t1}==1 then ${v.t2},${v.t3}=${v.packFn}(${v.sF}(${R(`${v.a}+1`)})) else ${varInvoke} end;` +
          `if ${v.c}==0 then for ${v.i}=1,${v.t3} do ${R(`${v.a}+${v.i}-1`)}=${v.t2}[${v.i}] end;${v.top}=${v.a}+${v.t3}-1 else for ${v.i}=1,${v.c}-1 do ${R(`${v.a}+${v.i}-1`)}=${v.t2}[${v.i}] end end end`;
      })(),
      RETURN: opts.registerPermutation
        ? `${v.closeUp}(0);if ${v.b}==0 then local ${v.t4}={};local ${v.t5}=${v.top}-${v.a}+1;for ${v.i}=1,${v.t5} do ${v.t4}[${v.i}]=${R(`${v.a}+${v.i}-1`)} end;return ${v.unpack}(${v.t4},1,${v.t5}) elseif ${v.b}==1 then return else local ${v.t4}={};local ${v.t5}=${v.b}-1;for ${v.i}=1,${v.t5} do ${v.t4}[${v.i}]=${R(`${v.a}+${v.i}-1`)} end;return ${v.unpack}(${v.t4},1,${v.t5}) end`
        : `${v.closeUp}(0);if ${v.b}==0 then return ${v.unpack}(${v.R},${v.a}+${v.pBias},${v.top}+${v.pBias}) elseif ${v.b}==1 then return else return ${v.unpack}(${v.R},${v.a}+${v.pBias},${v.a}+${v.b}-2+${v.pBias}) end`,
      RETURN_1: opts.registerPermutation
        ? `${v.closeUp}(0);if ${v.b}==1 then return elseif ${v.b}==2 then return ${R(v.a)} else local ${v.t4}={};local ${v.t5}=${v.b}==0 and(${v.top}-${v.a}+1)or(${v.b}-1);for ${v.i}=1,${v.t5} do ${v.t4}[${v.i}]=${R(`${v.a}+${v.i}-1`)} end;return ${v.unpack}(${v.t4},1,${v.t5}) end`
        : `${v.closeUp}(0);if ${v.b}==1 then return elseif ${v.b}==2 then return ${R(v.a)} elseif ${v.b}==0 then return ${v.unpack}(${v.R},${v.a}+${v.pBias},${v.top}+${v.pBias}) else return ${v.unpack}(${v.R},${v.a}+${v.pBias},${v.a}+${v.b}-2+${v.pBias}) end`,
      CLOSURE: `local ${v.t1}=${v.protos}[${v.b}+1];local ${v.t2}={};for ${v.i}=1,#${v.t1}[${idxUpvals}] do local ${v.t3}=${v.t1}[${idxUpvals}][${v.i}];` +
        `if ${v.t3}[1]==1 then local ${v.t4}=${v.t3}[2];local ${v.t5}=${v.openUp}[${v.t4}];if not ${v.t5} then ${v.t5}={0,${v.R},${regSlot(v.t4)}};${v.openUp}[${v.t4}]=${v.t5} end;${v.t2}[${v.i}]=${v.t5} ` +
        `else ${v.t2}[${v.i}]=${v.upvals}[${v.t3}[2]+1] end end;${R(v.a)}=${v.exec}(${v.t1},${v.env},${v.t2})`,
      VARARG: `local ${v.t1}=${v.b}==0 and #${v.args} or(${v.b}-1);for ${v.i}=1,${v.t1} do ${R(`${v.a}+${v.i}-1`)}=${v.args}[${v.i}] end;if ${v.b}==0 then ${v.top}=${v.a}+${v.t1}-1 end`,
      FORPREP: `${R(v.a)}=${R(v.a)}-${R(`${v.a}+2`)};${v.pc}=${v.pc}+${v.b}`,
      FORLOOP: `local ${v.t1}=${R(`${v.a}+2`)};local ${v.t2}=${R(v.a)}+${v.t1};${R(v.a)}=${v.t2};local ${v.t3}=${R(`${v.a}+1`)};` +
        `if(${v.t1}>0 and ${v.t2}<=${v.t3})or(${v.t1}<=0 and ${v.t2}>=${v.t3})then ${v.pc}=${v.pc}+${v.b};${R(`${v.a}+3`)}=${v.t2} end`,
      TFORLOOP: `if ${v.type}(${R(v.a)})==${encApiKey('table')} then local ${v.t3}=${v.getmetatable}(${R(v.a)});if ${v.type}(${v.t3})==${encApiKey('table')} and ${v.t3}[${encApiKey('__iter')}] then local ${v.t4},${v.t5},${v.t6}=${v.t3}[${encApiKey('__iter')}](${R(v.a)});${R(v.a)}=${v.t4};${R(`${v.a}+1`)}=${v.t5};${R(`${v.a}+2`)}=${v.t6} elseif not(${v.type}(${v.t3})==${encApiKey('table')} and ${v.t3}[${encApiKey('__call')}]) then ${R(`${v.a}+1`)}=${R(v.a)};${R(v.a)}=${v.env}[${encApiKey('next')}];${R(`${v.a}+2`)}=nil end end;local ${v.t1},${v.t2}=${v.packFn}(${R(v.a)}(${R(`${v.a}+1`)},${R(`${v.a}+2`)}));` +
        `for ${v.i}=1,${v.c} do ${R(`${v.a}+2+${v.i}`)}=${v.t1}[${v.i}] end;` +
        `if ${R(`${v.a}+3`)}~=nil then ${R(`${v.a}+2`)}=${R(`${v.a}+3`)} else ${v.pc}=${v.pc}+1 end`,
      SUPER_GETG_LOADK: `local ${v.t1}=${getConstExpr(`${v.b}+1`)};${R(v.a)}=(${v.t1}==${kRef('envLit')})and ${v.env} or ${v.env}[${v.t1}];${R(`${v.a}+1`)}=${getConstExpr(`${v.c}+1`)}`,
      SUPER_LOADK_RET: `${v.closeUp}(0);return ${getConstExpr(`${v.b}+1`)}`,
      SUPER_LOADK_SETG: `local ${v.t1}=${getConstExpr(`${v.b}+1`)};${R(v.a)}=${v.t1};${v.env}[${getConstExpr(`${v.c}+1`)}]=${v.t1}`,
      SUPER_EQ_JMP: cmpJmpHandler('=='),
      SUPER_LT_JMP: cmpJmpHandler('<'),
      SUPER_LE_JMP: cmpJmpHandler('<='),
      SUPER_TEST_JMP: `if(not ${R(v.a)})~=(${v.c}~=0)then ${v.pc}=${v.pc}+${v.b} end`,
      SUPER_LOADK_ADD: `local ${v.t1}=${getConstExpr(`${v.c}+1`)};${R(v.b)}=${v.t1};${R(v.a)}=${R(v.a)}+${v.t1}`,
      SUPER_LOADK_SUB: `local ${v.t1}=${getConstExpr(`${v.c}+1`)};${R(v.b)}=${v.t1};${R(v.a)}=${R(v.a)}-${v.t1}`,
      SUPER_LOADK_CALL: `local ${v.t4}=${getConstExpr(`${v.b}+1`)};${R(`${v.a}+1`)}=${v.t4};local ${v.sF}=${R(v.a)};if ${v.c}==1 then ${v.sF}(${v.t4}) elseif ${v.c}==2 then ${R(v.a)}=${v.sF}(${v.t4}) else local ${v.t2},${v.t3}=${v.packFn}(${v.sF}(${v.t4}));if ${v.c}==0 then for ${v.i}=1,${v.t3} do ${R(`${v.a}+${v.i}-1`)}=${v.t2}[${v.i}] end;${v.top}=${v.a}+${v.t3}-1 else for ${v.i}=1,${v.c}-1 do ${R(`${v.a}+${v.i}-1`)}=${v.t2}[${v.i}] end end end`,
      SUPER_MOVE_CALL: `local ${v.t4}=${R(v.b)};${R(`${v.a}+1`)}=${v.t4};local ${v.sF}=${R(v.a)};if ${v.c}==1 then ${v.sF}(${v.t4}) elseif ${v.c}==2 then ${R(v.a)}=${v.sF}(${v.t4}) else local ${v.t2},${v.t3}=${v.packFn}(${v.sF}(${v.t4}));if ${v.c}==0 then for ${v.i}=1,${v.t3} do ${R(`${v.a}+${v.i}-1`)}=${v.t2}[${v.i}] end;${v.top}=${v.a}+${v.t3}-1 else for ${v.i}=1,${v.c}-1 do ${R(`${v.a}+${v.i}-1`)}=${v.t2}[${v.i}] end end end`,
      SUPER_MOVE_RET: `${v.closeUp}(0);return ${R(v.b)}`,
      SUPER_NEWT_SETG: `local ${v.t1}={};${R(v.a)}=${v.t1};${v.env}[${getConstExpr(`${v.b}+1`)}]=${v.t1}`
    };

    // V10 Indistinguishable Fake/Decoy Opcodes (ALL use R(...) and real VM primitives!)
    opHandlers.FAKE0 = `${R(v.a)}=${v.bxor}(${R(v.b)} or 0,${v.c});if ${v.a}%2==1 then ${v.pc}=${v.pc}+1 end`;
    opHandlers.FAKE1 = `local ${v.t1}=${getConstExpr(`${v.b}+1`)};${R(v.a)}=${v.t1}`;
    opHandlers.FAKE2 = `local ${v.t1}=${R(v.b)};if ${v.t1}~=nil then ${R(v.a)}=${v.t1}[${R(v.c)}] end`;
    opHandlers.FAKE3 = `if((${R(v.a)}==${R(v.b)})~=(${v.c}~=0))then ${v.pc}=${v.pc}+1 end`;
    opHandlers.FAKE4 = `${R(v.a)}=${v.band}(${R(v.b)} or 1,${R(v.c)} or 255)`;
    opHandlers.FAKE5 = `${v.env}[${getConstExpr(`${v.b}+1`)}]=${R(v.c)}`;
    opHandlers.FAKE6 = `local ${v.t1},${v.t2}=${v.packFn}(${R(v.b)});${R(v.a)}=${v.t1}[1];${v.top}=${v.a}+${v.t2}`;
    opHandlers.FAKE7 = `${R(v.a)}=${v.lshift}(${R(v.b)} or 0,${v.c}%8)`;
    opHandlers.FAKE8 = `${R(v.a)}=${v.rshift}(${R(v.b)} or 0,${v.c}%8)`;
    opHandlers.FAKE9 = `local ${v.t1}=${R(v.a)};for ${v.i}=1,${v.b} do ${v.t1}[${v.c}+${v.i}]=${R(`${v.a}+${v.i}`)} end`;
    opHandlers.FAKE10 = `local ${v.t1},${v.t2}=${R(v.b)},${R(v.c)};${R(v.a)}=${v.t1}*${v.t2}`;
    opHandlers.FAKE11 = `${v.closeUp}(${v.a});${R(v.a)}=${R(v.b)}`;
    opHandlers.FAKE12 = `local ${v.t1}=${v.protos}[${v.b}+1];if ${v.t1} then ${R(v.a)}=${v.exec}(${v.t1},${v.env},${v.upvals}) end`;
    opHandlers.FAKE13 = `${R(v.a)}=${v.readUp}(${v.upvals}[${v.c}+1])`;
    opHandlers.FAKE14 = `${v.writeUp}(${v.upvals}[${v.b}+1],${R(v.c)})`;
    opHandlers.FAKE15 = `if ${opaqueTrue()} then ${R(v.a)}=${R(v.b)} else ${v.pc}=${v.pc}+${v.c} end`;
    opHandlers.FAKE16 = `local ${v.t1}=${v.tonumber}(${R(v.b)});${R(v.a)}=${v.t1} or ${R(v.c)}`;
    opHandlers.FAKE17 = `${R(v.a)}=${v.charLut}[(${v.b}+${v.c})%256]`;
    opHandlers.FAKE18 = `local ${v.t1}=${R(v.b)};${R(v.a)}=#${v.t1}-${v.c}`;
    opHandlers.FAKE19 = `local ${v.t1}=${getConstExpr(`${v.b}+1`)};${R(v.a)}=${v.env}[${v.t1}];${R(`${v.a}+1`)}=${R(v.c)}`;
    opHandlers.FAKE20 = `local ${v.sF}=${R(v.a)};local ${v.t1}=${v.b}==0 and(${v.top}-${v.a})or(${v.b}-1);local ${v.t4}={};for ${v.i}=1,${v.t1} do ${v.t4}[${v.i}]=${R(`${v.a}+${v.i}`)} end;local ${v.t2},${v.t3}=${v.packFn}(${v.sF}(${v.unpack}(${v.t4},1,${v.t1})));${R(v.a)}=${v.t2}[1]`;
    opHandlers.FAKE21 = `local ${v.sF}=${R(v.a)};local ${v.t1}=${v.b}-1;if ${v.t1}>=0 then local ${v.t2},${v.t3}=${v.packFn}(${v.sF}(${R(`${v.a}+1`)}));${v.top}=${v.a}+${v.t3} end`;
    opHandlers.FAKE22 = `local ${v.sF}=${R(v.a)};${R(v.a)}=${v.sF}(${R(`${v.a}+1`)},${R(`${v.a}+2`)})`;
    opHandlers.FAKE23 = `${R(v.a)}=${R(v.b)}+${R(v.c)};${v.pc}=${v.pc}+0`;
    opHandlers.FAKE24 = `${R(v.a)}=${R(v.b)}-${R(v.c)}`;
    opHandlers.FAKE25 = `local ${v.t1}=${R(v.b)};${R(v.a)}=${v.floor}(${v.t1}/(${R(v.c)} or 1))`;
    opHandlers.FAKE26 = `if((${R(v.b)}<${R(v.c)})==(${v.a}~=0))then ${v.pc}=${v.pc}+1 end`;
    opHandlers.FAKE27 = `if(not ${R(v.a)})==(${v.b}~=0)then ${v.pc}=${v.pc}+${v.c} end`;
    opHandlers.FAKE28 = `${R(`${v.a}+1`)}=${R(v.c)};${R(v.a)}=${R(v.b)}[${R(v.c)}]`;
    opHandlers.FAKE29 = `local ${v.t1}=${R(v.a)};${v.t1}[${R(v.c)}]=${R(v.b)}`;
    opHandlers.FAKE30 = `local ${v.t1}=${R(v.b)};for ${v.i}=${v.b}+1,${v.c} do ${v.t1}=${v.t1}..${R(v.i)} end;${R(v.a)}=${v.t1}`;
    opHandlers.FAKE31 = `${v.closeUp}(${v.a});return ${R(v.b)}`;
    opHandlers.FAKE32 = `local ${v.t1}=${getConstExpr(`${v.c}+1`)};${R(v.b)}=${v.t1};${R(v.a)}=${R(v.a)}*${v.t1}`;
    opHandlers.FAKE33 = `local ${v.t1}=${getConstExpr(`${v.b}+1`)};${R(v.c)}=${v.t1};${R(v.a)}=${R(v.a)}+${v.t1}`;
    opHandlers.FAKE34 = `local ${v.t4}=${getConstExpr(`${v.b}+1`)};${R(`${v.a}+1`)}=${v.t4};local ${v.sF}=${R(v.a)};if ${v.c}==2 then ${R(v.a)}=${v.sF}(${v.t4}) end`;
    opHandlers.FAKE35 = `local ${v.t4}=${R(v.b)};${R(`${v.a}+1`)}=${v.t4};local ${v.sF}=${R(v.a)};if ${v.c}==1 then ${v.sF}(${v.t4}) end`;
    opHandlers.FAKE36 = `local ${v.t1}={};${R(v.a)}=${v.t1};${v.env}[${getConstExpr(`${v.c}+1`)}]=${v.t1}`;
    opHandlers.FAKE37 = `${v.closeUp}(0);if ${opaqueTrue()} then return ${R(v.a)} else return ${R(v.b)} end`;
    opHandlers.FAKE38 = `local ${v.t1}=${getConstExpr(`${v.b}+1`)};${R(v.a)}=(${v.t1}==${kRef('envLit')})and ${v.env} or ${v.env}[${v.t1}];${R(`${v.a}+1`)}=${R(v.c)}`;
    opHandlers.FAKE39 = `if((${R(v.b)}~=${R(v.c)})==(${v.a}~=0))then ${v.pc}=${v.pc}+${v.b} end`;

    function obfNumFast(num) {
      const k1 = rng.nextInt(23, 991);
      const k2 = rng.nextInt(11, 499);
      return rng.nextInt(0, 1) === 0 ? `(${num + k1 - k2}-${k1}+${k2})` : `(${num - k1}+${k1})`;
    }
    const decoyLeafPool = activeFakes.length > 0 ? activeFakes : ['FAKE0', 'FAKE1', 'FAKE4'];
    function wrapLeaf(codeStr) {
      if (opts.junkInjection && !isInnerFast && rng.nextInt(0, 3) === 0) {
        const fakeOp = decoyLeafPool[rng.nextInt(0, decoyLeafPool.length - 1)];
        return `if ${opaqueTrue()} then ${codeStr} else ${opHandlers[fakeOp]} end`;
      }
      return codeStr;
    }
    function buildDispatchTree(lo, hi) {
      if (lo === hi) return wrapLeaf(opHandlers[opPerm[lo]]);
      if (hi - lo === 1) {
        if (rng.nextInt(0, 1) === 0) {
          return `if ${v.op}==${obfNumFast(lo)} then ${wrapLeaf(opHandlers[opPerm[lo]])} else ${wrapLeaf(opHandlers[opPerm[hi]])} end`;
        }
        return `if ${v.op}~=${obfNumFast(lo)} then ${wrapLeaf(opHandlers[opPerm[hi]])} else ${wrapLeaf(opHandlers[opPerm[lo]])} end`;
      }
      const span = hi - lo;
      const quarter = Math.max(1, span >> 2);
      const mid = rng.nextInt(lo + quarter, hi - quarter);
      if (rng.nextInt(0, 1) === 0) {
        return `if ${v.op}<=${obfNumFast(mid)} then ${buildDispatchTree(lo, mid)} else ${buildDispatchTree(mid + 1, hi)} end`;
      }
      return `if ${v.op}>${obfNumFast(mid)} then ${buildDispatchTree(mid + 1, hi)} else ${buildDispatchTree(lo, mid)} end`;
    }

    const dispatchCode = buildDispatchTree(0, opPerm.length - 1);

    const bodyParts = [];
    bodyParts.push(`return(function(...)local ${v.outerOk},${v.outerRes}=pcall(function()`);
    bodyParts.push(`local ${v.env}=(getfenv and getfenv(0))or _ENV or _G;`);
    bodyParts.push(`local ${v.schar}=${v.env}[${decEsc('string')}][${decEsc('char')}];local ${v.tconcat}=${v.env}[${decEsc('table')}][${decEsc('concat')}];local ${v.charLut}={};for ${v.i}=0,255 do ${v.charLut}[${v.i}]=${v.schar}(${v.i}) end;`);
    bodyParts.push(`local function ${v.joinTree}(${v.jtA})local ${v.jtN}=#${v.jtA};if ${v.jtN}==0 then return "" elseif ${v.jtN}==1 then return ${v.jtA}[1] end;while ${v.jtN}>1 do local ${v.jtK}=0;for ${v.jtI}=1,${v.jtN},2 do ${v.jtK}=${v.jtK}+1;if ${v.jtI}<${v.jtN} then ${v.jtA}[${v.jtK}]=${v.jtA}[${v.jtI}]..${v.jtA}[${v.jtI}+1] else ${v.jtA}[${v.jtK}]=${v.jtA}[${v.jtI}] end end;${v.jtN}=${v.jtK} end;return ${v.jtA}[1] end;`);
    bodyParts.push(`local function ${v.decKey}(${v.dkT},${v.dkK})local ${v.dkR}="";for ${v.dkI}=1,#${v.dkT} do ${v.dkR}=${v.dkR}..${v.charLut}[${decKeyExpr}] end;return ${v.dkR} end;`);
    bodyParts.push(`local ${v.floor}=${v.env}[${encApiKey('math')}][${encApiKey('floor')}];`);
    bodyParts.push(`local ${v.sbyte},${v.ssub}=${v.env}[${encApiKey('string')}][${encApiKey('byte')}],${v.env}[${encApiKey('string')}][${encApiKey('sub')}];`);
    bodyParts.push(`local ${v.select},${v.type},${v.getmetatable},${v.tonumber},${v.pairsFn},${v.setmt}=${v.env}[${encApiKey('select')}],${v.env}[${encApiKey('type')}],${v.env}[${encApiKey('getmetatable')}],${v.env}[${encApiKey('tonumber')}],${v.env}[${encApiKey('pairs')}],${v.env}[${encApiKey('setmetatable')}];`);
    bodyParts.push(`local ${v.printFn},${v.pcallFn}=${v.env}[${encApiKey('print')}],${v.env}[${encApiKey('pcall')}];`);
    bodyParts.push(`local ${v.unpack}=${v.env}[${encApiKey('table')}][${encApiKey('unpack')}]or ${v.env}[${encApiKey('unpack')}];`);
    bodyParts.push(`local ${v.packFn};do local ${v.t1}=${encApiKey('#')};${v.packFn}=function(...)return{...},${v.select}(${v.t1},...)end end;`);
    const bitFallback = `local ${v.bitRef}=${v.env}[${encApiKey('bit32')}]or ${v.env}[${encApiKey('bit')}];` +
      `local ${v.band}=(${v.bitRef} and ${v.bitRef}[${encApiKey('band')}])or function(${v.bx},${v.by})local ${v.br},${v.bp}=0.0,1.0;${v.bx}=${v.bx}%4294967296.0;${v.by}=${v.by}%4294967296.0;while ${v.bx}>0 and ${v.by}>0 do local ${v.ba},${v.bb}=${v.bx}%2,${v.by}%2;if ${v.ba}+${v.bb}==2 then ${v.br}=${v.br}+${v.bp} end;${v.bx}=(${v.bx}-${v.ba})/2;${v.by}=(${v.by}-${v.bb})/2;${v.bp}=${v.bp}*2.0 end;if ${v.br}<2147483648 then return ${v.floor}(${v.br}) end;return ${v.br} end;` +
      `local ${v.bxor}=(${v.bitRef} and ${v.bitRef}[${encApiKey('bxor')}])or function(${v.bx},${v.by})local ${v.br},${v.bp}=0.0,1.0;${v.bx}=${v.bx}%4294967296.0;${v.by}=${v.by}%4294967296.0;while ${v.bx}>0 or ${v.by}>0 do local ${v.ba},${v.bb}=${v.bx}%2,${v.by}%2;if ${v.ba}~=${v.bb} then ${v.br}=${v.br}+${v.bp} end;${v.bx}=(${v.bx}-${v.ba})/2;${v.by}=(${v.by}-${v.bb})/2;${v.bp}=${v.bp}*2.0 end;if ${v.br}<2147483648 then return ${v.floor}(${v.br}) end;return ${v.br} end;` +
      `local ${v.lshift}=(${v.bitRef} and ${v.bitRef}[${encApiKey('lshift')}])or function(${v.bx},${v.bn})return(${v.bx}*(2^${v.bn}))%4294967296 end;` +
      `local ${v.rshift}=(${v.bitRef} and ${v.bitRef}[${encApiKey('rshift')}])or function(${v.bx},${v.bn})return ${v.floor}((${v.bx}%4294967296)/(2^${v.bn}))end;`;
    bodyParts.push(bitFallback);
    bodyParts.push(`local ${v.opSaltVar}=${obfNum(opSaltVarVal)};`);
    bodyParts.push(`local ${v.tamperFlag}=${obfNum(tamperOkVal)};local ${v.trapTbl}={${trapPool.map(x => obfNum(x)).join(',')}};local function ${v.trapFn}()local ${v.t1}="";for ${v.i}=0,${obfNum(trapBytes.length - 1)} do ${v.t1}=${v.t1}..${v.charLut}[${v.bxor}(${v.trapTbl}[${obfNum(trapOff)}+${v.i}*${obfNum(trapStride)}+1],(${obfNum(trapKey)}+${v.i}*${obfNum(trapMul)}+${v.i}*${v.i}*${obfNum(trapQuad)})%256)] end;${v.printFn}(${v.t1}) end;`);

    // Checkless Anti-Hook Fingerprint folded into rtSig (silently corrupts VM if hooked!)
    bodyParts.push(`local ${v.rtSig}=${opts.antiSpy ? `((${v.type}(${v.pcallFn})==${encApiKey('function')} and 17 or 3)+(${v.type}(${v.sbyte})==${encApiKey('function')} and 31 or 5)+(${v.type}(${v.tconcat})==${encApiKey('function')} and 47 or 7)+(${v.sbyte}(${encApiKey('A')})==65 and 73 or 11))` : '0'};`);
    if (opts.antiHook) {
      bodyParts.push(`if ${v.type}(${v.pcallFn})~=${encApiKey('function')} or ${v.type}(${v.sbyte})~=${encApiKey('function')} or ${v.type}(${v.tconcat})~=${encApiKey('function')} or ${v.type}(${v.getmetatable})~=${encApiKey('function')} then return nil end;`);
      bodyParts.push(`local ${v.dbgTbl}=${v.env}[${encApiKey('debug')}];if ${v.type}(${v.dbgTbl})==${encApiKey('table')} then local ${v.dbgInfo}=${v.dbgTbl}[${encApiKey('getinfo')}];local ${v.dbgLuau}=${v.dbgTbl}[${encApiKey('info')}];if ${v.type}(${v.dbgInfo})==${encApiKey('function')} then local ${v.t4},${v.chkRef}=${v.pcallFn}(${v.dbgInfo},function()end,${encApiKey('S')});if ${v.t4} and ${v.chkRef} and ${v.chkRef}.what~=${encApiKey('Lua')} then ${v.rtSig}=${v.bxor}(${v.rtSig},37);return nil end;local ${v.chkFns}={${v.dbgInfo},${v.schar},${v.sbyte},${v.tconcat},${v.tonumber}};for ${v.i}=1,#${v.chkFns} do local ${v.chkOk},${v.chkInfo}=${v.pcallFn}(${v.dbgInfo},${v.chkFns}[${v.i}],${encApiKey('S')});if ${v.chkOk} and ${v.chkInfo} and ${v.chkInfo}.what and ${v.chkInfo}.what~=${encApiKey('C')} then ${v.rtSig}=${v.bxor}(${v.rtSig},37);return nil end end elseif ${v.type}(${v.dbgLuau})==${encApiKey('function')} then local ${v.t4},${v.chkRef}=${v.pcallFn}(${v.dbgLuau},function()end,${encApiKey('s')});if ${v.t4} and ${v.chkRef}==${encApiKey('[C]')} then ${v.rtSig}=${v.bxor}(${v.rtSig},37);return nil end;local ${v.chkFns}={${v.schar},${v.sbyte},${v.tconcat},${v.tonumber}};for ${v.i}=1,#${v.chkFns} do local ${v.chkOk},${v.chkInfo}=${v.pcallFn}(${v.dbgLuau},${v.chkFns}[${v.i}],${encApiKey('s')});if ${v.chkOk} and ${v.chkInfo} and ${v.chkInfo}~=${encApiKey('[C]')} then ${v.rtSig}=${v.bxor}(${v.rtSig},37);return nil end end end end;`);
    }

    // Optional Roblox PlaceId Lock (encrypted game.PlaceId check)
    const allowedPlaceIds = opts.placeIdLock
      ? opts.placeIdLock.split(/[,\s]+/).map(x => Number(x)).filter(x => Number.isFinite(x) && x > 0)
      : [];
    if (allowedPlaceIds.length > 0 && !options._isStage2) {
      const checks = allowedPlaceIds.map(pid => `${v.pidVal}~=${obfNum(pid)}`).join(' and ');
      bodyParts.push(`local ${v.gmRef}=${v.env}[${encApiKey('game')}];local ${v.pidVal}=(${v.type}(${v.gmRef})==${encApiKey('userdata')} or ${v.type}(${v.gmRef})==${encApiKey('table')})and ${v.gmRef}[${encApiKey('PlaceId')}]or nil;if ${checks} then return nil end;`);
    }
    if (opts.antiTiming) {
      bodyParts.push(`local ${v.osTbl}=${v.env}[${encApiKey('os')}];local ${v.clkFn}=(${v.type}(${v.osTbl})==${encApiKey('table')} and ${v.type}(${v.osTbl}[${encApiKey('clock')}])==${encApiKey('function')})and ${v.osTbl}[${encApiKey('clock')}]or nil;local ${v.t0}=${v.clkFn} and ${v.clkFn}()or 0;`);
    }

    // Interleaved payload + decoy chunk reconstruction
    bodyParts.push(`local ${v.chunkTbl}={${chunkPool.map(c => `"${c}"`).join(',')}};`);
    bodyParts.push(`local ${v.idxTbl}={${realIndices.map(idx => `${v.floor}(${obfNum(idx)})`).join(',')}};`);
    bodyParts.push(`local ${v.payloadBuf}={};for ${v.i}=1,#${v.idxTbl} do ${v.payloadBuf}[${v.i}]=${v.chunkTbl}[${v.idxTbl}[${v.i}]] end;`);
    bodyParts.push(`local ${v.payload}=${v.joinTree}(${v.payloadBuf});`);
    bodyParts.push(`local ${v.decoySbox}="${decoySboxStr}";local ${v.sboxRaw}={${invSboxEnc.join(',')}};local ${v.alphaT}={${alphaEnc.join(',')}};local ${v.alphaBuf}={};for ${v.i}=1,64 do ${v.alphaBuf}[${v.i}]=${v.charLut}[${v.bxor}(${v.alphaT}[${v.i}],(${obfNum(alphaKey)}+(${v.i}-1)*${obfNum(alphaMul)})%256)] end;local ${v.alpha}=${v.joinTree}(${v.alphaBuf});`);

    // V10.3 Scattered Incremental VM Integrity Hash (NO plaintext vmMat, NO plaintext S-box/alpha!)
    bodyParts.push(`local ${v.vmChk}=${obfNum(0x5A5A5)};local function ${v.hStep}(${v.hArg})for ${v.i}=1,#${v.hArg} do ${v.vmChk}=(${v.bxor}(${v.vmChk},${v.sbyte}(${v.hArg},${v.i}))*${obfNum(chkPrime)})%1048576 end end;`);
    bodyParts.push(`${v.hStep}(${v.alpha});${v.hStep}(${v.decoySbox});for ${v.i}=1,256 do ${v.vmChk}=(${v.bxor}(${v.vmChk},${v.sboxRaw}[${v.i}])*${obfNum(chkPrime)})%1048576 end;${isInnerFast ? '' : `for ${v.i}=1,#${v.chunkTbl} do ${v.hStep}(${v.chunkTbl}[${v.i}]) end;`}for ${v.i}=1,#${v.idxTbl} do ${v.vmChk}=(${v.bxor}(${v.vmChk},${v.band}(${v.idxTbl}[${v.i}],255))*${obfNum(chkPrime)})%1048576 end;${v.vmChk}=(${v.bxor}(${v.vmChk},${v.band}(${v.opSaltVar},255))*${obfNum(chkPrime)})%1048576;${v.vmChk}=(${v.bxor}(${v.vmChk},${v.band}(${v.tamperFlag},255))*${obfNum(chkPrime)})%1048576;`);

    // Decrypt inverse S-Box BOUND to vmChk (silent corruption if VM is edited!)
    bodyParts.push(`local ${v.invSboxTbl}={};local ${v.t6}=${v.bxor}(${obfNum(sboxMaskBound)},${v.band}(${v.vmChk},255));for ${v.i}=0,255 do ${v.invSboxTbl}[${v.i}]=${v.bxor}(${v.sboxRaw}[${v.i}+1],(${v.t6}+${v.i}*${obfNum(sboxStep)})%256) end;`);
    bodyParts.push(`if ${v.vmChk}~=${obfNum(vmHash >>> 0)} or ${v.type}(${v.printFn})~=${encApiKey('function')} or ${v.type}(${v.pcallFn})~=${encApiKey('function')} or ${v.type}(${v.sbyte})~=${encApiKey('function')} or ${v.type}(${v.tconcat})~=${encApiKey('function')} then return nil end;`);

    const stInit = rng.nextInt(100, 190);
    const stDecode = rng.nextInt(191, 290);
    const stFeistelB = rng.nextInt(291, 390);
    const stFeistelF = rng.nextInt(391, 490);
    const stSbox = rng.nextInt(491, 590);
    const stDecrypt = rng.nextInt(591, 690);
    const stVerify = rng.nextInt(691, 790);
    const stDecoy1 = rng.nextInt(791, 860);
    const stDecoy2 = rng.nextInt(861, 930);
    const stExit = rng.nextInt(931, 999);

    bodyParts.push(`local ${v.alphaMap}={};for ${v.i}=1,64 do ${v.alphaMap}[${v.sbyte}(${v.alpha},${v.i})]=${v.i}-1 end;`);
    bodyParts.push(`local ${v.raw}={};local ${v.pad}=${obfNum(padLen)};local ${v.state}=${obfNum(stInit)};local ${v.key}=${v.bxor}(${obfNum(masterKeyBound)},${v.vmChk});local ${v.chk}=${obfNum(chkInit & 0xFFFFF)};`);

    const decodeBlock = `if #${v.alpha}~=64 or ${v.type}(${v.payload})~=${encApiKey('string')} then ${v.tamperFlag}=0 end;` +
      `local ${v.plen}=#${v.payload};if ${v.plen}%4~=0 then ${v.tamperFlag}=0 end;` +
      `if ${v.tamperFlag}==${obfNum(tamperOkVal)} then local ${v.t5}=0;local ${v.t4}=${v.env}[${encApiKey('task')}];${v.t4}=${v.t4} and ${v.t4}[${encApiKey('wait')}];for ${v.i}=1,${v.plen},4 do if ${v.t4} and ${v.i}>1 and ${v.i}%24000==1 then ${v.t4}() end;local ${v.c1}=${v.alphaMap}[${v.sbyte}(${v.payload},${v.i})];local ${v.c2}=${v.alphaMap}[${v.sbyte}(${v.payload},${v.i}+1)];local ${v.c3}=${v.alphaMap}[${v.sbyte}(${v.payload},${v.i}+2)];local ${v.c4}=${v.alphaMap}[${v.sbyte}(${v.payload},${v.i}+3)];` +
      `if not(${v.c1} and ${v.c2} and ${v.c3} and ${v.c4})then ${v.tamperFlag}=0;break end;` +
      `local ${v.cn}=${v.c1}*262144+${v.c2}*4096+${v.c3}*64+${v.c4};${v.t5}=${v.t5}+1;${v.raw}[${v.t5}]=${v.band}(${v.rshift}(${v.cn},16),255);${v.t5}=${v.t5}+1;${v.raw}[${v.t5}]=${v.band}(${v.rshift}(${v.cn},8),255);${v.t5}=${v.t5}+1;${v.raw}[${v.t5}]=${v.band}(${v.cn},255) end;` +
      `for ${v.i}=1,${v.pad} do ${v.raw}[#${v.raw}]=nil end end;`;

    const v8UnlayerBlock = isInnerFast ? '' : `if ${v.tamperFlag}==${obfNum(tamperOkVal)} and #${v.raw}>0 then local ${v.permTmp}={};local ${v.t6}=#${v.raw};for ${v.i}=0,${v.t6}-1 do ${v.permTmp}[${v.i}+1]=${v.raw}[((${v.i}*${obfNum(permA)}+${obfNum(permB)})%${v.t6})+1] end;${v.raw}=${v.permTmp};for ${v.i}=${v.t6},2,-1 do ${v.raw}[${v.i}]=${v.bxor}(${v.raw}[${v.i}],(${v.raw}[${v.i}-1]*${obfNum(fbMul)}+${obfNum(fbAdd)})%256) end end;`;
    const feistelBackBlock = isInnerFast ? '' : (v8UnlayerBlock + `if ${v.tamperFlag}==${obfNum(tamperOkVal)} then for ${v.i}=1,#${v.raw}-1 do ${v.raw}[${v.i}]=${v.bxor}(${v.raw}[${v.i}],(${v.raw}[${v.i}+1]+${obfNum(feistelKey2)})%256) end end;`);
    const feistelFwdBlock = isInnerFast ? '' : `if ${v.tamperFlag}==${obfNum(tamperOkVal)} then for ${v.i}=#${v.raw},2,-1 do ${v.raw}[${v.i}]=${v.bxor}(${v.raw}[${v.i}],(${v.raw}[${v.i}-1]+${obfNum(feistelKey1)})%256) end end;`;
    const sboxBlock = isInnerFast ? '' : `if ${v.tamperFlag}==${obfNum(tamperOkVal)} then for ${v.i}=1,#${v.raw} do ${v.raw}[${v.i}]=${v.invSboxTbl}[${v.raw}[${v.i}]] end end;`;
    const decryptBlock = isInnerFast ? '' : (`if ${v.tamperFlag}==${obfNum(tamperOkVal)} then for ${v.i}=1,#${v.raw} do ${v.key}=(${v.key}*${obfNum(lcgA)}+${obfNum(lcgC)})%1048576;local ${v.cm}=${v.band}(${v.bxor}(${v.rshift}(${v.key},12),((${v.i}-1)*${obfNum(streamMul)})),255);` +
      `local ${v.cv}=${v.bxor}(${v.raw}[${v.i}],${v.cm});${v.raw}[${v.i}]=${v.cv};${v.chk}=${v.bxor}(${v.chk},${v.cv});${v.chk}=(${v.chk}*${obfNum(chkPrime)})%1048576 end end;`);

    if (opts.controlFlowFlattening) {
      // V10 Shuffled CFF State Machine with Opaque Decoy States
      const cffBranches = [
        { id: stInit, code: `${v.state}=${opaqueTrue()} and ${obfNum(stDecode)} or ${obfNum(stDecoy1)};` },
        { id: stDecode, code: `${decodeBlock}${v.state}=${opaqueTrue()} and ${obfNum(stFeistelB)} or ${obfNum(stDecoy2)};` },
        { id: stFeistelB, code: `${feistelBackBlock}${v.state}=${obfNum(stFeistelF)};` },
        { id: stFeistelF, code: `${feistelFwdBlock}${v.state}=${obfNum(stSbox)};` },
        { id: stSbox, code: `${sboxBlock}${v.state}=${obfNum(stDecrypt)};` },
        { id: stDecrypt, code: `${decryptBlock}${v.state}=${obfNum(stVerify)};` },
        { id: stVerify, code: (opts.antiTamper ? `if ${v.tamperFlag}~=${obfNum(tamperOkVal)} or ${v.chk}~=${obfNum(checksum >>> 0)} then return nil end;` : '') + `${v.state}=${obfNum(stExit)};` },
        { id: stDecoy1, code: `for ${v.i}=1,#${v.raw} do ${v.raw}[${v.i}]=${v.bxor}(${v.raw}[${v.i}],${obfNum(rng.nextInt(19, 233))}) end;${v.state}=${obfNum(stDecoy2)};` },
        { id: stDecoy2, code: `${v.key}=(${v.key}*${obfNum(rng.nextInt(13, 97))}+${obfNum(rng.nextInt(101, 997))})%1048576;${v.state}=${obfNum(stExit)};` }
      ];
      const shuffledCff = rng.shuffle(cffBranches);
      bodyParts.push(`while ${v.state}~=${obfNum(stExit)} do `);
      for (let bi = 0; bi < shuffledCff.length; bi++) {
        const br = shuffledCff[bi];
        const kw = bi === 0 ? 'if' : 'elseif';
        bodyParts.push(`${kw} ${v.state}==${obfNum(br.id)} then ${br.code}`);
      }
      bodyParts.push(`else ${v.state}=${obfNum(stExit)} end end;`);
    } else {
      bodyParts.push(decodeBlock + feistelBackBlock + feistelFwdBlock + sboxBlock + decryptBlock);
      if (opts.antiTamper) {
        bodyParts.push(`if ${v.tamperFlag}~=${obfNum(tamperOkVal)} or ${v.chk}~=${obfNum(checksum >>> 0)} then return nil end;`);
      }
    }

    if (opts.antiTiming && !isInnerFast && !options._isStage2) {
      bodyParts.push(`if ${v.clkFn} and(${v.clkFn}()-${v.t0})>45.0 then return nil end;`);
    }

    // V10 Runtime Constant Table (ALL salts MBA-obfuscated & key-bound to vmChk + chk + rtSig!)
    bodyParts.push(`local ${v.kTbl}={` +
      `[${kId.opSalt1}]=${obfNum(opSalt1)},` +
      `[${kId.opQuadSalt}]=${obfNum(opQuadSalt)},` +
      `[${kId.opSalt2Dyn}]=${v.bxor}(${v.bxor}(${v.bxor}(${obfNum(opSalt2Bound)},${v.band}(${v.chk},255)),${v.band}(${v.rshift}(${v.vmChk},8),255)),${v.rtSig}),` +
      `[${kId.aSalt1}]=${obfNum(aSalt1)},` +
      `[${kId.aQuadSalt}]=${obfNum(aQuadSalt)},` +
      `[${kId.aSalt2Dyn}]=${v.bxor}(${obfNum(aSalt2Bound)},${v.band}(${v.vmChk},65535)),` +
      `[${kId.aRollMul}]=${obfNum(aRollMul)},` +
      `[${kId.bSalt1}]=${obfNum(bSalt1)},` +
      `[${kId.bQuadSalt}]=${obfNum(bQuadSalt)},` +
      `[${kId.bSalt2Dyn}]=${v.bxor}(${obfNum(bSalt2Bound)},${v.band}(${v.chk},65535)),` +
      `[${kId.bRollMul}]=${obfNum(bRollMul)},` +
      `[${kId.cSalt1}]=${obfNum(cSalt1)},` +
      `[${kId.cQuadSalt}]=${obfNum(cQuadSalt)},` +
      `[${kId.cSalt2Dyn}]=${v.bxor}(${obfNum(cSalt2Bound)},${v.band}(${v.bxor}(${v.vmChk},${v.chk}),65535)),` +
      `[${kId.cRollMul}]=${obfNum(cRollMul)},` +
      `[${kId.rollMul}]=${obfNum(rollMul)},` +
      `[${kId.rollAdd}]=${obfNum(rollAdd)},` +
      `[${kId.strMul}]=${obfNum(strMul)},` +
      `[${kId.strFbMul}]=${obfNum(strFbMul)},` +
      `[${kId.strSeedXor}]=${obfNum(strSeedXor)},` +
      `[${kId.numMul}]=${obfNum(numMul)},` +
      `[${kId.kBias}]=${obfNum(kBias)},` +
      `[${kId.tagNum}]=${obfNum(tagNum)},` +
      `[${kId.tagStr}]=${obfNum(tagStr)},` +
      `[${kId.tagStrSplit}]=${obfNum(tagStrSplit)},` +
      `[${kId.envLit}]=${encApiKey('_ENV')},` +
      `[${kId.tblLit}]=${encApiKey('table')},` +
      `[${kId.hashLit}]=${encApiKey('#')},` +
      `[${kId.rbxWait}]=(function()local _tk=${v.env}[${encApiKey('task')}];local _tw=(${v.type}(_tk)==${encApiKey('table')} and ${v.type}(_tk[${encApiKey('wait')}])==${encApiKey('function')})and _tk[${encApiKey('wait')}]or nil;if not _tw then return nil end;local _co=${v.env}[${encApiKey('coroutine')}];local _iy=(${v.type}(_co)==${encApiKey('table')} and ${v.type}(_co[${encApiKey('isyieldable')}])==${encApiKey('function')})and _co[${encApiKey('isyieldable')}]or nil;return function()if not _iy or _iy() then _tw() end end end)()` +
      `};`);

    if (didCompress) {
      // Pure-Lua LZ77 bytecode decompressor inside scoped block (zero extra top-level locals)
      bodyParts.push(`do local ${v.sOut}=${v.raw};local ${v.t2},${v.t3},${v.t4},${v.t5}={},0,2,#${v.sOut};while ${v.t4}<=${v.t5} do local ${v.t6}=${v.sOut}[${v.t4}];${v.t4}=${v.t4}+1;if ${v.t6}<128 then local ${v.sl}=${v.t6}+1;for ${v.i}=0,${v.sl}-1 do ${v.t3}=${v.t3}+1;${v.t2}[${v.t3}]=${v.sOut}[${v.t4}+${v.i}] end;${v.t4}=${v.t4}+${v.sl} else local ${v.sl}=${v.t6}-125;local ${v.sk}=${v.sOut}[${v.t4}]+${v.sOut}[${v.t4}+1]*256;${v.t4}=${v.t4}+2;local ${v.sPrev}=${v.t3}-${v.sk};for ${v.i}=1,${v.sl} do ${v.t3}=${v.t3}+1;${v.t2}[${v.t3}]=${v.t2}[${v.sPrev}+${v.i}] end end end;${v.raw}=${v.t2} end;`);
    }
    bodyParts.push(`local ${v.pos}=1;`);
    bodyParts.push(`local function ${v.ru8}()local ${v.t1}=${v.raw}[${v.pos}];${v.pos}=${v.pos}+1;return ${v.t1}+0 end;`);
    bodyParts.push(`local function ${v.ru32}()local ${v.t1}=${v.pos};${v.pos}=${v.t1}+4;return ${v.raw}[${v.t1}]+${v.raw}[${v.t1}+1]*256+${v.raw}[${v.t1}+2]*65536+${v.raw}[${v.t1}+3]*16777216.0 end;`);
    bodyParts.push(`local function ${v.rf64}()local ${v.numK}=${v.ru8}();local ${v.t1}=${kRef('numMul')};local ${v.b1},${v.b2},${v.b3},${v.b4},${v.b5},${v.b6},${v.b7},${v.b8}=${v.bxor}(${v.ru8}(),(${v.numK})%256),${v.bxor}(${v.ru8}(),(${v.numK}+${v.t1})%256),${v.bxor}(${v.ru8}(),(${v.numK}+${v.t1}*2)%256),${v.bxor}(${v.ru8}(),(${v.numK}+${v.t1}*3)%256),${v.bxor}(${v.ru8}(),(${v.numK}+${v.t1}*4)%256),${v.bxor}(${v.ru8}(),(${v.numK}+${v.t1}*5)%256),${v.bxor}(${v.ru8}(),(${v.numK}+${v.t1}*6)%256),${v.bxor}(${v.ru8}(),(${v.numK}+${v.t1}*7)%256);` +
      `local ${v.sign}=(${v.b8}>=128)and -1 or 1;local ${v.exp}=(${v.b8}%128)*16+${v.floor}(${v.b7}/16);` +
      `local ${v.mant}=((${v.b7}%16)*281474976710656)+(${v.b6}*1099511627776)+(${v.b5}*4294967296)+(${v.b4}*16777216.0)+(${v.b3}*65536)+(${v.b2}*256)+${v.b1};` +
      `if ${v.exp}==0 then if ${v.mant}==0 then return ${v.sign}*0 else return ${v.sign}*(${v.mant}*(2^-1074)) end elseif ${v.exp}==2047 then return(${v.mant}==0)and(${v.sign}*(1/0))or(0/0) else local ${v.fv}=${v.sign}*((1+${v.mant}/4503599627370496)*(2^(${v.exp}-1023)));if ${v.fv}%1==0 and ${v.fv}>=-2147483648 and ${v.fv}<=2147483647 then return ${v.floor}(${v.fv}) end;return ${v.fv} end end;`);

    // V11 Ephemeral Zero-Cache S-Box + Rolling Feedback String Decryption (NO plaintext string cache in memory!)
    if (!opts.ephemeralConstants) { bodyParts.push(`local ${v.strCache}={};`); }
    if (opts.constantEncryption) {
      const cacheHit = opts.ephemeralConstants ? '' : `local ${v.t5}=${v.strCache}[${v.t2}];if ${v.t5}~=nil then return ${v.t5} end;`;
      const cacheSet = opts.ephemeralConstants ? '' : `${v.strCache}[${v.t2}]=${v.sF};`;
      bodyParts.push(`local function ${v.rstr}()local ${v.sl}=${v.ru32}();local ${v.sk}=${v.bxor}(${v.raw}[${v.pos}]+0,${kRef('strSeedXor')});local ${v.t5}=${v.pos};${v.pos}=${v.t5}+1+${v.sl};local ${v.st}={};for ${v.i}=1,${v.sl} do ${v.st}[${v.i}]=${v.raw}[${v.t5}+${v.i}]+0 end;return{${obfNum(strMarker)},${v.sk},${v.st}} end;`);
      bodyParts.push(`local function ${v.decStr}(${v.p_cs},${v.t1})local ${v.t2}=${v.p_cs}[${v.t1}];if ${v.t2}==nil then ${v.trapFn}();return "" end;if ${v.type}(${v.t2})==${kRef('tblLit')} then ${cacheHit}if ${v.t2}[1]==${obfNum(strMarker)} then local ${v.t3}=${v.t2}[2];local ${v.t4}=${v.t2}[3];local ${v.sOut}={};local ${v.sPrev}=${v.t3};local ${v.t6}=#${v.t4};for ${v.i}=${v.t6},1,-1 do local ${v.sByte}=${v.bxor}(${v.invSboxTbl}[${v.t4}[${v.i}]],(${v.sPrev}*${kRef('strFbMul')}+${v.t3}+(${v.t6}-${v.i})*${kRef('strMul')})%256);${v.sPrev}=${v.sByte};${v.sOut}[${v.t6}-${v.i}+1]=${v.charLut}[${v.sByte}] end;local ${v.sF}=${v.joinTree}(${v.sOut});${cacheSet}return ${v.sF} elseif ${v.t2}[1]==${obfNum(strSplitMarker)} then local ${v.sOut}={};local ${v.shN}=0;local ${v.shT}=${v.t2}[2];for ${v.shI}=1,#${v.shT} do local ${v.t3}=${v.shT}[${v.shI}][2];local ${v.t4}=${v.shT}[${v.shI}][3];local ${v.sPrev}=${v.t3};local ${v.t6}=#${v.t4};for ${v.i}=${v.t6},1,-1 do local ${v.sByte}=${v.bxor}(${v.invSboxTbl}[${v.t4}[${v.i}]],(${v.sPrev}*${kRef('strFbMul')}+${v.t3}+(${v.t6}-${v.i})*${kRef('strMul')})%256);${v.sPrev}=${v.sByte};${v.shN}=${v.shN}+1;${v.sOut}[${v.shN}]=${v.charLut}[${v.sByte}] end end;local ${v.sF}=${v.joinTree}(${v.sOut});${cacheSet}return ${v.sF} end end;return ${v.t2} end;`);
    } else {
      bodyParts.push(`local function ${v.rstr}()local ${v.sl}=${v.ru32}();local ${v.sk}=${v.bxor}(${v.ru8}(),${kRef('strSeedXor')});local ${v.st}={};for ${v.i}=1,${v.sl} do ${v.st}[${v.i}]=${v.ru8}() end;local ${v.sOut}={};local ${v.sPrev}=${v.sk};for ${v.i}=${v.sl},1,-1 do local ${v.sByte}=${v.bxor}(${v.invSboxTbl}[${v.st}[${v.i}]],(${v.sPrev}*${kRef('strFbMul')}+${v.sk}+(${v.sl}-${v.i})*${kRef('strMul')})%256);${v.sPrev}=${v.sByte};${v.sOut}[${v.sl}-${v.i}+1]=${v.charLut}[${v.sByte}] end;return ${v.joinTree}(${v.sOut}) end;`);
    }

    bodyParts.push(`local function ${v.rproto}()local ${v.p_np},${v.p_va},${v.p_ms},${v.p_psalt},${v.p_pbias},${v.p_pstride},${v.p_pmod},${v.p_cstride}=${v.ru8}(),${v.ru8}(),${v.ru8}(),${v.ru8}(),${v.ru32}(),${v.ru8}(),${v.ru32}(),${v.ru8}();` +
      (opts.multiIsa ? `local ${v.t1}={};local ${v.t2}=${v.ru8}();for ${v.i}=0,${v.t2}-1 do ${v.t1}[${v.i}]=${v.bxor}(${v.ru8}(),(${v.p_psalt}+${v.i}*7)%256) end;` : '') +
      `local ${v.p_nc}=${v.ru32}();local ${v.p_cs}={};for ${v.i}=1,${v.p_nc} do local ${v.p_ct}=${v.ru8}();local ${v.t6}=${v.i}*${v.p_cstride}+${kRef('kBias')};if ${v.p_ct}==${kRef('tagNum')} then ${v.p_cs}[${v.t6}]=${v.rf64}() elseif ${v.p_ct}==${kRef('tagStr')} then ${v.p_cs}[${v.t6}]=${v.rstr}() elseif ${v.p_ct}==${kRef('tagStrSplit')} then local ${v.shN}=${v.ru8}();local ${v.shT}={};for ${v.shI}=1,${v.shN} do ${v.shT}[${v.shI}]=${v.rstr}() end;${v.p_cs}[${v.t6}]={${obfNum(strSplitMarker)},${v.shT}} end end;` +
      `local ${v.p_ndc}=${v.ru8}();for ${v.i}=1,${v.p_ndc} do ${v.p_cs}[${v.i}*${v.p_cstride}+${kRef('kBias')}+1]=${v.rstr}() end;` +
      `local ${v.p_nu}=${v.ru32}();local ${v.p_us}={};for ${v.i}=1,${v.p_nu} do ${v.p_us}[${v.i}]={${v.ru8}(),${v.ru8}()} end;` +
      `local ${v.p_rn}=${v.ru32}();local ${v.p_rs}={};for ${v.i}=1,${v.p_rn} do local ${v.p_rk}=${v.ru32}();${v.p_rs}[${v.p_rk}]=${v.ru8}() end;` +
      (isOpal
        ? `local ${v.p_ni}=${v.ru32}();local ${v.p_cd}={};local ${v.p_rs}={};local ${v.sOut}={};local ${v.t4}={};for ${v.i}=1,${v.p_ni} do ` +
          `local ${v.t5}=${v.pos};${v.pos}=${v.t5}+13;local ${v.op}=${v.raw}[${v.t5}]+0;` +
          (opts.multiIsa ? `${v.op}=${v.t1}[${v.op}];` : '') +
          `local ${v.a}=${v.raw}[${v.t5}+1]+${v.raw}[${v.t5}+2]*256+${v.raw}[${v.t5}+3]*65536+${v.raw}[${v.t5}+4]*16777216.0;if ${v.a}>=2147483648 then ${v.a}=${v.a}-4294967296 end;` +
          `local ${v.b}=${v.raw}[${v.t5}+5]+${v.raw}[${v.t5}+6]*256+${v.raw}[${v.t5}+7]*65536+${v.raw}[${v.t5}+8]*16777216.0;if ${v.b}>=2147483648 then ${v.b}=${v.b}-4294967296 end;` +
          `local ${v.c}=${v.raw}[${v.t5}+9]+${v.raw}[${v.t5}+10]*256+${v.raw}[${v.t5}+11]*65536+${v.raw}[${v.t5}+12]*16777216.0;if ${v.c}>=2147483648 then ${v.c}=${v.c}-4294967296 end;` +
          `${v.p_cd}[${v.i}]=${v.op};${v.p_rs}[${v.i}]=${v.a};${v.sOut}[${v.i}]=${v.b};${v.t4}[${v.i}]=${v.c} end;`
        : opts.vmCompression
        ? `local ${v.p_ni}=${v.ru32}();local ${v.p_cd}={};local ${v.roll}=0;for ${v.i}=1,${v.p_ni} do ` +
          (opts.rollingOpcodes ? `local ${v.rsVal}=${v.p_rs}[${v.i}];if ${v.rsVal} then ${v.roll}=${v.rsVal} end;` : '') +
          `local ${v.t5}=${v.pos};${v.pos}=${v.t5}+13;local ${v.pcMod}=${v.i}%251;local ${v.t6}=${v.pcMod}*${v.pcMod};local ${v.op}=${v.raw}[${v.t5}]+0;local ${v.p_it}={};` +
          `${v.p_it}[${idxOp}]=${v.bxor}(${v.op},(${v.i}*${kRef('opSalt1')}+${v.t6}*${kRef('opQuadSalt')}+${kRef('opSalt2Dyn')}+${v.p_psalt}+${v.roll})%256);` +
          `${v.p_it}[${idxA}]=((${v.raw}[${v.t5}+1]+${v.raw}[${v.t5}+2]*256+${v.raw}[${v.t5}+3]*65536+${v.raw}[${v.t5}+4]*16777216.0)+(${v.i}*${kRef('aSalt1')}+${v.t6}*${kRef('aQuadSalt')}+${kRef('aSalt2Dyn')}+${v.roll}*${kRef('aRollMul')}))%4294967296;` +
          `${v.p_it}[${idxB}]=((${v.raw}[${v.t5}+5]+${v.raw}[${v.t5}+6]*256+${v.raw}[${v.t5}+7]*65536+${v.raw}[${v.t5}+8]*16777216.0)+(${v.i}*${kRef('bSalt1')}+${v.t6}*${kRef('bQuadSalt')}+${kRef('bSalt2Dyn')}+${v.roll}*${kRef('bRollMul')}))%4294967296;` +
          `${v.p_it}[${idxC}]=((${v.raw}[${v.t5}+9]+${v.raw}[${v.t5}+10]*256+${v.raw}[${v.t5}+11]*65536+${v.raw}[${v.t5}+12]*16777216.0)+(${v.i}*${kRef('cSalt1')}+${v.t6}*${kRef('cQuadSalt')}+${kRef('cSalt2Dyn')}+${v.roll}*${kRef('cRollMul')}))%4294967296;` +
          (opts.rollingOpcodes ? `${v.roll}=(${v.roll}*${kRef('rollMul')}+${v.op}+${kRef('rollAdd')})%256;` : '') +
          `${v.p_cd}[${v.i}]=${v.p_it} end;`
        : `local ${v.p_ni}=${v.ru32}();local ${v.p_cd}={};for ${v.i}=1,${v.p_ni} do local ${v.t5}=${v.pos};${v.pos}=${v.t5}+13;local ${v.p_it}={};${v.p_it}[${idxOp}]=${v.raw}[${v.t5}]+0;${v.p_it}[${idxA}]=${v.raw}[${v.t5}+1]+${v.raw}[${v.t5}+2]*256+${v.raw}[${v.t5}+3]*65536+${v.raw}[${v.t5}+4]*16777216.0;${v.p_it}[${idxB}]=${v.raw}[${v.t5}+5]+${v.raw}[${v.t5}+6]*256+${v.raw}[${v.t5}+7]*65536+${v.raw}[${v.t5}+8]*16777216.0;${v.p_it}[${idxC}]=${v.raw}[${v.t5}+9]+${v.raw}[${v.t5}+10]*256+${v.raw}[${v.t5}+11]*65536+${v.raw}[${v.t5}+12]*16777216.0;${v.p_cd}[${v.i}]=${v.p_it} end;`
      ) +
      `local ${v.p_npr}=${v.ru32}();local ${v.p_ps}={};for ${v.i}=1,${v.p_npr} do ${v.p_ps}[${v.i}]=${v.rproto}() end;` +
      `local ${v.p_res}={};${v.p_res}[${idxParams}]=${v.p_np};${v.p_res}[${idxVararg}]=${v.p_va};${v.p_res}[${idxStack}]=${v.p_ms};${v.p_res}[${idxConsts}]=${v.p_cs};${v.p_res}[${idxUpvals}]=${v.p_us};${v.p_res}[${idxCode}]=${v.p_cd};${v.p_res}[${idxProtos}]=${v.p_ps};${v.p_res}[${idxPSalt}]=${v.p_psalt};${v.p_res}[${idxPBias}]=${v.p_pbias};${v.p_res}[${idxPStride}]=${v.p_pstride};${v.p_res}[${idxPMod}]=${v.p_pmod};${v.p_res}[${idxPCStride}]=${v.p_cstride};${v.p_res}[${idxRSync}]=${v.p_rs};${v.p_res}[${idxDecoyA}]=${isOpal ? v.sOut : (opts.multiIsa ? v.t1 : '{}')};${v.p_res}[${idxDecoyB}]=${isOpal ? v.t4 : v.p_ni};return ${v.p_res} end;`);

    bodyParts.push(`local ${v.t1},${v.root}=${v.pcallFn}(${v.rproto});if not ${v.t1} or not ${v.root} then return nil end;`);
    if (opts.antiDump) { bodyParts.push(`${v.chunkTbl}=nil;${v.idxTbl}=nil;${v.payloadBuf}=nil;${v.payload}=nil;${v.raw}=nil;`); }

    bodyParts.push(`local function ${v.readUp}(${v.uArg})if ${v.uArg}[1]==1 then return ${v.uArg}[2] else return ${v.uArg}[2][${v.uArg}[3]] end end;`);
    bodyParts.push(`local function ${v.writeUp}(${v.uArg},${v.uVal})if ${v.uArg}[1]==1 then ${v.uArg}[2]=${v.uVal} else ${v.uArg}[2][${v.uArg}[3]]=${v.uVal} end end;`);

    bodyParts.push(`local function ${v.exec}(${v.proto},${v.env},${v.upvals})` +
      `local ${v.np}=${v.proto}[${idxParams}];local ${v.pSalt}=${v.proto}[${idxPSalt}];local ${v.pBias}=${v.proto}[${idxPBias}];local ${v.pCStride}=${v.proto}[${idxPCStride}];` +
      (opts.registerPermutation ? `local ${v.pStride}=${v.proto}[${idxPStride}];local ${v.pMod}=${v.proto}[${idxPMod}];` : '') +
      `local ${v.consts}=${v.proto}[${idxConsts}];local ${v.code}=${v.proto}[${idxCode}];local ${v.protos}=${v.proto}[${idxProtos}];local ${v.rSync}=${v.proto}[${idxRSync}];` +
      ((opts.multiIsa || isOpal) ? `local ${v.shT}=${v.proto}[${idxDecoyA}];` : '') +
      `local ${v.b1},${v.b2},${v.b3}=${kRef('opSalt1')},${kRef('opQuadSalt')},${kRef('opSalt2Dyn')};` +
      `local ${v.b4},${v.b5},${v.b6},${v.b7}=${kRef('aSalt1')},${kRef('aQuadSalt')},${kRef('aSalt2Dyn')},${kRef('aRollMul')};` +
      `local ${v.b8},${v.c1},${v.c2},${v.c3}=${kRef('bSalt1')},${kRef('bQuadSalt')},${kRef('bSalt2Dyn')},${kRef('bRollMul')};` +
      `local ${v.c4},${v.sl},${v.sk},${v.sPrev}=${kRef('cSalt1')},${kRef('cQuadSalt')},${kRef('cSalt2Dyn')},${kRef('cRollMul')};` +
      `local ${v.shN},${v.shI},${v.numK},${v.fv}=${kRef('rollMul')},${kRef('rollAdd')},${kRef('hashLit')},${kRef('tblLit')};` +
      `return function(...)`);
    bodyParts.push(`local ${v.R}={};${isStackVm ? `local ${v.S}={};local ${v.sp}=0;` : ''}local ${v.args}={};local ${v.narg}=${v.select}(${v.numK},...);` +
      `for ${v.i}=1,${v.np} do ${R(`${v.i}-1`)}=${v.select}(${v.i},...) end;` +
      `if ${v.proto}[${idxVararg}]==1 then for ${v.i}=${v.np}+1,${v.narg} do ${v.args}[${v.i}-${v.np}]=${v.select}(${v.i},...) end end;` +
      `local ${v.roll}=0;local ${v.pc}=1;local ${v.top}=0;local ${v.openUp}={};` +
      `local function ${v.closeUp}(${v.cFrom})for ${v.ck},${v.cu} in ${v.pairsFn}(${v.openUp})do if ${v.ck}>=${v.cFrom} then ${v.cu}[1]=1;${v.cu}[2]=${v.R}[${v.cu}[3]];${v.openUp}[${v.ck}]=nil end end end;` +
      (isOpal
        ? `local ${v.t4}=${v.proto}[${idxDecoyB}];` + (opts.robloxAntiFreeze ? `local ${v.t3}=${kRef('rbxWait')};local ${v.t2}=0;` : '') + `while true do ` + (opts.robloxAntiFreeze ? `if ${v.t3} then ${v.t2}=${v.t2}+1;if ${v.t2}>=40000 then ${v.t2}=0;${v.t3}() end end;` : '') + `local ${v.op}=${v.code}[${v.pc}];if not ${v.op} then ${v.trapFn}();return end;local ${v.a}=${v.rSync}[${v.pc}];local ${v.b}=${v.shT}[${v.pc}];local ${v.c}=${v.t4}[${v.pc}];${v.pc}=${v.pc}+1;${dispatchCode} end end end;`
        : (opts.robloxAntiFreeze ? `local ${v.t3}=${kRef('rbxWait')};local ${v.t2}=0;` : '') + `while true do ` + (opts.robloxAntiFreeze ? `if ${v.t3} then ${v.t2}=${v.t2}+1;if ${v.t2}>=25000 then ${v.t2}=0;${v.t3}() end end;` : '') + `local ${v.ins}=${v.code}[${v.pc}];if not ${v.ins} then ${v.trapFn}();return end;` +
          (opts.rollingOpcodes ? `local ${v.rsVal}=${v.rSync}[${v.pc}];if ${v.rsVal} then ${v.roll}=${v.rsVal} end;` : '') +
          `local ${v.pcMod}=${v.pc}%251;local ${v.t6}=${v.pcMod}*${v.pcMod};` +
          `local ${v.op}=${v.bxor}(${v.ins}[${idxOp}],(${v.pc}*${v.b1}+${v.t6}*${v.b2}+${v.b3}+${v.pSalt}+${v.roll})%256);` +
          `local ${v.a}=(${v.ins}[${idxA}]-(${v.pc}*${v.b4}+${v.t6}*${v.b5}+${v.b6}+${v.roll}*${v.b7}))%4294967296;if ${v.a}>=2147483648 then ${v.a}=${v.a}-4294967296 end;` +
          `local ${v.b}=(${v.ins}[${idxB}]-(${v.pc}*${v.b8}+${v.t6}*${v.c1}+${v.c2}+${v.roll}*${v.c3}))%4294967296;if ${v.b}>=2147483648 then ${v.b}=${v.b}-4294967296 end;` +
          `local ${v.c}=(${v.ins}[${idxC}]-(${v.pc}*${v.c4}+${v.t6}*${v.sl}+${v.sk}+${v.roll}*${v.sPrev}))%4294967296;if ${v.c}>=2147483648 then ${v.c}=${v.c}-4294967296 end;` +
          (opts.rollingOpcodes ? `${v.roll}=(${v.roll}*${v.shN}+${v.op}+${v.shI})%256;` : '') +
          (opts.multiIsa ? `${v.op}=${v.shT}[${v.op}];` : '') +
          `${v.pc}=${v.pc}+1;${dispatchCode} end end end;`
      ));

    // Strict Two-Phase Execution Gate with full 4-salt cryptographic seal
    const hbExpected = ((opSalt2 ^ (aSalt2 & 0xFF) ^ (bSalt2 & 0xFF) ^ (cSalt2 & 0xFF) ^ (vmHash & 0xFF) ^ (checksum & 0xFF)) & 0xFF);
    const outerSealK = rng.nextInt(41, 491);
    bodyParts.push(`local ${v.t1}=${v.bxor}(${v.bxor}(${v.bxor}(${v.bxor}(${v.bxor}(${kRef('opSalt2Dyn')},${v.band}(${kRef('aSalt2Dyn')},255)),${v.band}(${kRef('bSalt2Dyn')},255)),${v.band}(${kRef('cSalt2Dyn')},255)),${v.band}(${v.vmChk},255)),${v.band}(${v.chk},255));if ${v.t1}~=${obfNum(hbExpected)} or ${v.tamperFlag}~=${obfNum(tamperOkVal)} or ${v.type}(${v.trapTbl})~=${encApiKey('table')} or #${v.trapTbl}~=${obfNum(trapTotalLen)} or ${v.type}(${v.trapFn})~=${encApiKey('function')} or ${v.type}(${v.pairsFn})~=${encApiKey('function')} or ${v.type}(${v.packFn})~=${encApiKey('function')} or ${v.type}(${v.unpack})~=${encApiKey('function')} or ${v.type}(${v.select})~=${encApiKey('function')} or ${v.type}(${v.tonumber})~=${encApiKey('function')} or ${v.type}(${v.getmetatable})~=${encApiKey('function')} or ${v.type}(${v.floor})~=${encApiKey('function')} or ${v.type}(${v.ssub})~=${encApiKey('function')} or ${v.type}(${v.schar})~=${encApiKey('function')} or ${v.type}(${v.band})~=${encApiKey('function')} or ${v.type}(${v.bxor})~=${encApiKey('function')} or ${v.type}(${v.lshift})~=${encApiKey('function')} or ${v.type}(${v.rshift})~=${encApiKey('function')} or ${v.type}(${v.root})~=${encApiKey('table')} or ${v.type}(${v.root}[${idxCode}])~=${encApiKey('table')} or #${v.root}[${idxCode}]==0 then return nil end;`);
    if (opts.envProxy) {
      const protectedGlobals = [
        'print', 'warn', 'error', 'assert', 'pcall', 'xpcall',
        'pairs', 'ipairs', 'next', 'type', 'typeof', 'tostring', 'tonumber',
        'select', 'unpack', 'setmetatable', 'getmetatable', 'rawget', 'rawset',
        'rawequal', 'rawlen', 'math', 'string', 'table', 'bit32', 'utf8',
        'coroutine', 'os', 'task', 'tick', 'time', 'wait', 'delay', 'spawn',
        'game', 'workspace', 'script', 'Instance', 'Vector3', 'Vector2',
        'CFrame', 'Color3', 'UDim', 'UDim2', 'Enum', 'TweenInfo', 'Random',
        'DateTime', 'buffer', 'require'
      ];
      bodyParts.push(`local ${v.envProxy}=${v.env};if ${v.type}(${v.setmt})==${encApiKey('function')} then local ${v.envSnap}={};local ${v.snapKeys}={${protectedGlobals.map(k => encApiKey(k)).join(',')}};for ${v.i}=1,#${v.snapKeys} do local ${v.envKey}=${v.snapKeys}[${v.i}];local ${v.envVal}=${v.env}[${v.envKey}];if ${v.envVal}~=nil then ${v.envSnap}[${v.envKey}]=${v.envVal} end end;${v.envProxy}=${v.setmt}({},{[${encApiKey('__index')}]=function(_,${v.envKey})local ${v.envVal}=${v.envSnap}[${v.envKey}];if ${v.envVal}~=nil then return ${v.envVal} end;return ${v.env}[${v.envKey}] end,[${encApiKey('__newindex')}]=function(_,${v.envKey},${v.envVal})if ${v.envSnap}[${v.envKey}]~=nil then ${v.envSnap}[${v.envKey}]=${v.envVal} else ${v.env}[${v.envKey}]=${v.envVal} end end,[${encApiKey('__metatable')}]=${encApiKey('AegisV11')}}) end;`);
      bodyParts.push(`return{${v.exec}(${v.root},${v.envProxy},{}),${v.pcallFn},${v.packFn},${v.trapFn},${v.t1}};`);
    } else {
      bodyParts.push(`return{${v.exec}(${v.root},${v.env},{}),${v.pcallFn},${v.packFn},${v.trapFn},${v.t1}};`);
    }
    const oNum = (n) => { const d = rng.nextInt(13, 311); return `(${n + d}-${d})`; };
    const outerTrapExpr = outerTrapMode === 0
      ? `(${v.outerT}[${oNum(outerTrapOff)}+${v.outerI}*${oNum(outerTrapStride)}+1]-(${oNum(outerTrapKey)}+${v.outerI}*${oNum(outerTrapMul)}+${v.outerI}*${v.outerI}*${oNum(outerTrapQuad)}))%256`
      : outerTrapMode === 1
        ? `(${v.outerT}[${oNum(outerTrapOff)}+${v.outerI}*${oNum(outerTrapStride)}+1]+(${oNum(outerTrapKey)}+${v.outerI}*${oNum(outerTrapMul)}+${v.outerI}*${v.outerI}*${oNum(outerTrapQuad)}))%256`
        : `((${oNum(outerTrapKey)}+${v.outerI}*${oNum(outerTrapMul)}+${v.outerI}*${v.outerI}*${oNum(outerTrapQuad)})-${v.outerT}[${oNum(outerTrapOff)}+${v.outerI}*${oNum(outerTrapStride)}+1])%256`;
    bodyParts.push(`end);local ${v.outerEnv}=(getfenv and getfenv(0))or _ENV or _G;if not ${v.outerOk} or ${v.outerEnv}[${decEsc('type')}](${v.outerRes})~=${decEsc('table')} or ${v.outerRes}[5]~=(${hbExpected + outerSealK}-${outerSealK}) then local ${v.outerT}={${outerTrapPool.map(x => oNum(x)).join(',')}};local ${v.outerR}="";for ${v.outerI}=0,${oNum(trapBytes.length - 1)} do ${v.outerR}=${v.outerR}..${v.outerEnv}[${decEsc('string')}][${decEsc('char')}](${outerTrapExpr}) end;${v.outerEnv}[${decEsc('print')}](${v.outerR});return end;local ${v.execOk},${v.execRes}=${v.outerRes}[2](function(...)local ${v.outerA},${v.outerB}=${v.outerRes}[3](${v.outerRes}[1](...));${v.outerA}.n=${v.outerB};return ${v.outerA} end,...);if not ${v.execOk} then ${v.outerRes}[4]();return end;return(${v.outerEnv}[${decEsc('table')}][${decEsc('unpack')}]or ${v.outerEnv}[${decEsc('unpack')}])(${v.execRes},1,${v.execRes}.n or #${v.execRes}) end)(...)`);

    const sep = opts.minify ? '' : '\n';
    let stage1 = bodyParts.join(sep);
    if (opts.loadingNotice && !options.doubleVmify && !options._isStage2) {
      stage1 = `local __nE=(getfenv and getfenv(0))or _ENV or _G;if __nE and __nE.print then __nE.print("[Aegis V11] Loading... May take some time.") end;if __nE and __nE.pcall and __nE.game then __nE.pcall(function() local __sg=__nE.game:GetService("StarterGui");if __sg and __sg.SetCore then __sg:SetCore("SendNotification",{Title="Aegis V11",Text="May take some time...",Duration=5}) end end);if __nE.task and __nE.task.wait then __nE.task.wait(5) end end;` + (opts.minify ? '' : '\n') + stage1;
    }
    if (opts.watermark && !options.doubleVmify) {
      const cleanWm = opts.watermark.replace(/[\r\n]+/g, ' ');
      stage1 = `--[[ ${cleanWm} ]]` + (opts.minify ? '' : '\n') + stage1;
    }
    if (options.doubleVmify) {
      let stage2 = obfuscate(stage1, {
        ...options,
        doubleVmify: false,
        _isStage2: true,
        vmArch: (opts.heterogeneousVm && stage1.length < 70000) ? 'stack' : 'register',
        watermark: '',
        seed: (seed ^ 0x5A5A5A5A) >>> 0
      });
      if (opts.loadingNotice) {
        stage2 = `local __nE=(getfenv and getfenv(0))or _ENV or _G;if __nE and __nE.print then __nE.print("[Aegis V11] Loading... May take some time.") end;if __nE and __nE.pcall and __nE.game then __nE.pcall(function() local __sg=__nE.game:GetService("StarterGui");if __sg and __sg.SetCore then __sg:SetCore("SendNotification",{Title="Aegis V11",Text="May take some time...",Duration=5}) end end);if __nE.task and __nE.task.wait then __nE.task.wait(5) end end;` + (opts.minify ? '' : '\n') + stage2;
      }
      if (opts.watermark) {
        const cleanWm = opts.watermark.replace(/[\r\n]+/g, ' ');
        stage2 = `--[[ ${cleanWm} ]]` + (opts.minify ? '' : '\n') + stage2;
      }
      return stage2;
    }
    return stage1;
  }

  return { obfuscate, tokenize, parse, compileChunk, extractForensicId, bundleModules };
}));
