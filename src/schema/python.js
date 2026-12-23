// A small Python reader, enough for Django model files: a tokenizer with indentation, and a parser for module and
// class statements whose values are expressions (calls, names, attributes, literals). It never runs the code.

const KEYWORDS = new Set(['class', 'def', 'async', 'import', 'from', 'as', 'if', 'elif', 'else', 'try', 'except', 'finally', 'with', 'for', 'while', 'return', 'pass', 'lambda', 'not', 'and', 'or', 'in', 'is', 'None', 'True', 'False']);
const OPEN = { '(': ')', '[': ']', '{': '}' };

// → tokens { t: 'name'|'num'|'str'|'op'|'newline'|'indent'|'dedent'|'end', v, line }
function tokenize(src) {
  const out = [];
  const s = String(src).replace(/\r\n?/g, '\n');
  const indents = [0];
  let i = 0, line = 1, depth = 0, atLineStart = true;
  const push = (t, v) => out.push({ t, v, line });
  while (i < s.length) {
    if (atLineStart && depth === 0) {
      let col = 0, j = i;
      while (j < s.length && (s[j] === ' ' || s[j] === '\t')) { col += s[j] === '\t' ? 8 - (col % 8) : 1; j++; }
      if (s[j] === '\n' || s[j] === '#' || j >= s.length) { // blank or comment line: no indentation change
        i = j;
        if (s[i] === '#') while (i < s.length && s[i] !== '\n') i++;
        if (s[i] === '\n') { i++; line++; }
        continue;
      }
      if (col > indents[indents.length - 1]) { indents.push(col); push('indent', col); }
      while (col < indents[indents.length - 1]) { indents.pop(); push('dedent', col); }
      i = j;
      atLineStart = false;
    }
    const c = s[i];
    if (c === '\n') {
      if (depth === 0) { push('newline'); atLineStart = true; }
      i++; line++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\f') { i++; continue; }
    if (c === '\\' && s[i + 1] === '\n') { i += 2; line++; continue; }
    if (c === '#') { while (i < s.length && s[i] !== '\n') i++; continue; }
    // Strings, with optional prefixes and triple quotes.
    const m = /^([rRbBuUfF]{0,2})('''|"""|'|")/.exec(s.slice(i, i + 5));
    if (m && (m[1] === '' || /[A-Za-z]/.test(c))) {
      const q = m[2];
      const raw = /r/i.test(m[1]);
      let j = i + m[0].length, value = '';
      const startLine = line;
      while (j < s.length) {
        if (!raw && s[j] === '\\') { const n = s[j + 1]; value += n === 'n' ? '\n' : n === 't' ? '\t' : n === '\n' ? '' : n; if (n === '\n') line++; j += 2; continue; }
        if (raw && s[j] === '\\') { value += s[j] + (s[j + 1] || ''); if (s[j + 1] === '\n') line++; j += 2; continue; }
        if (s.startsWith(q, j)) { j += q.length; break; }
        if (s[j] === '\n') { if (q.length === 1) break; line++; }
        value += s[j];
        j++;
      }
      out.push({ t: 'str', v: value, line: startLine, f: /f/i.test(m[1]) });
      i = j;
      continue;
    }
    if (/[A-Za-z_À-￿]/.test(c)) {
      let j = i + 1;
      while (j < s.length && /[\wÀ-￿]/.test(s[j])) j++;
      push('name', s.slice(i, j));
      i = j;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(s[i + 1]))) {
      const n = /^(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*)?\.?\d[\d_]*(?:[eE][+-]?\d+)?[jJ]?)/.exec(s.slice(i));
      push('num', n[0]);
      i += n[0].length || 1;
      continue;
    }
    const three = s.slice(i, i + 3), two = s.slice(i, i + 2);
    const op = ['**=', '//=', '>>=', '<<=', '...'].includes(three) ? three : ['**', '//', '==', '!=', '<=', '>=', '->', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', ':=', '<<', '>>'].includes(two) ? two : c;
    if (OPEN[op]) depth++;
    else if (op === ')' || op === ']' || op === '}') depth = Math.max(0, depth - 1);
    push('op', op);
    i += op.length;
  }
  if (out.length && out[out.length - 1].t !== 'newline') push('newline');
  while (indents.length > 1) { indents.pop(); push('dedent', 0); }
  push('end');
  return out;
}

// ── Expressions → small trees: { k: 'name'|'attr'|'call'|'str'|'num'|'const'|'list'|'tuple'|'dict'|'other', ... , text, line }
// opts.bodies: also read the statements inside module-level functions (with their parameters), and keep `with` and
// `for` statements as nodes with their header (for Alembic migrations). Off by default.
function parser(tokens, opts = {}) {
  let p = 0;
  const peek = (o = 0) => tokens[p + o];
  const is = (t, v) => peek().t === t && (v === undefined || peek().v === v);
  const eat = (t, v) => { if (is(t, v)) return tokens[p++]; return null; };
  // Source-like text for a token range: no spaces inside calls and around "=" in keyword arguments.
  const TIGHT = new Set(['(', ')', '[', ']', '{', '}', '.', ',', ':', '=']);
  const textOf = (a, b) => {
    let out = '';
    for (let k = a; k < b; k++) {
      const x = tokens[k];
      if (x.t === 'newline' || x.t === 'indent' || x.t === 'dedent' || x.t === 'end') continue;
      if (x.t === 'op' && x.v === ',' && tokens[k + 1]?.t === 'op' && [')', ']', '}'].includes(tokens[k + 1].v)) continue; // trailing comma
      let v = x.t === 'str' ? x.v : String(x.v ?? '');
      if (x.t === 'str') { while (tokens[k + 1]?.t === 'str' && k + 1 < b) v += tokens[++k].v; v = JSON.stringify(v); } // "a" "b" is one string
      const word = x.t === 'name' || x.t === 'num' || x.t === 'str';
      const last = out[out.length - 1];
      if (out && last !== ' ' && (word ? /[\w"'\])}]/.test(last) : !TIGHT.has(x.v) && !/[([{.]$/.test(out))) out += ' ';
      out += v;
      if (x.t === 'op' && (x.v === ',' || (!TIGHT.has(x.v) && x.v !== '-' && x.v !== '*' && x.v !== '**' && x.v !== '~'))) out += ' ';
    }
    return out.replace(/ +/g, ' ').replace(/ ([)\]}])/g, '$1').trim();
  };

  function skipBalanced() {
    let depth = 0;
    do {
      const x = tokens[p++];
      if (x.t === 'op' && OPEN[x.v]) depth++;
      else if (x.t === 'op' && (x.v === ')' || x.v === ']' || x.v === '}')) depth--;
      if (x.t === 'end') return;
    } while (depth > 0);
  }

  function atom() {
    const start = p;
    const x = peek();
    if (x.t === 'name' && x.v === 'lambda') {
      while (!is('end') && !is('newline') && !(is('op', ',') || is('op', ')'))) p++;
      return { k: 'other', text: textOf(start, p) };
    }
    if (x.t === 'name' && (x.v === 'None' || x.v === 'True' || x.v === 'False')) { p++; return { k: 'const', value: x.v === 'None' ? null : x.v === 'True', text: x.v }; }
    if (x.t === 'name' && x.v === 'not') { p++; const e = unary(); return { k: 'other', text: `not ${e.text}` }; }
    if (x.t === 'name') { p++; return { k: 'name', id: x.v, text: x.v }; }
    if (x.t === 'num') { p++; return { k: 'num', value: Number(x.v.replace(/_/g, '')), text: x.v }; }
    if (x.t === 'str') {
      let v = '';
      const f = x.f;
      while (is('str')) v += tokens[p++].v;
      return { k: 'str', value: v, text: JSON.stringify(v), fstring: !!f };
    }
    if (x.t === 'op' && x.v === '(') {
      p++;
      const items = [];
      let comma = false;
      while (!is('op', ')') && !is('end')) {
        items.push(expr());
        if (eat('op', ',')) comma = true; else if (!is('op', ')')) { skipTo(')'); break; }
      }
      eat('op', ')');
      return items.length === 1 && !comma ? items[0] : { k: 'tuple', items, text: textOf(start, p) };
    }
    if (x.t === 'op' && x.v === '[') {
      p++;
      const items = [];
      while (!is('op', ']') && !is('end')) {
        items.push(expr());
        if (is('name', 'for')) { skipTo(']'); break; }
        if (!eat('op', ',')) { if (!is('op', ']')) skipTo(']'); break; }
      }
      eat('op', ']');
      return { k: 'list', items, text: textOf(start, p) };
    }
    if (x.t === 'op' && x.v === '{') {
      p++;
      const items = [];
      while (!is('op', '}') && !is('end')) {
        if (eat('op', '**')) { expr(); } else {
          const key = expr();
          if (eat('op', ':')) items.push([key, expr()]); else items.push([key, null]);
        }
        if (is('name', 'for')) { skipTo('}'); break; }
        if (!eat('op', ',')) { if (!is('op', '}')) skipTo('}'); break; }
      }
      eat('op', '}');
      return { k: 'dict', items, text: textOf(start, p) };
    }
    if (x.t === 'op' && (x.v === '-' || x.v === '+' || x.v === '~')) { p++; const e = unary(); return e.k === 'num' && x.v === '-' ? { ...e, value: -e.value, text: `-${e.text}` } : { k: 'other', text: `${x.v}${e.text}` }; }
    if (x.t === 'op' && (x.v === '*' || x.v === '**')) { p++; const e = unary(); return { k: 'star', value: e, text: `${x.v}${e.text}` }; }
    if (x.t === 'op' && x.v === '...') { p++; return { k: 'other', text: '...' }; }
    p++;
    return { k: 'other', text: x.v ?? '' };
  }

  function skipTo(close) {
    let depth = 0;
    while (!is('end')) {
      const x = peek();
      if (x.t === 'op' && OPEN[x.v]) depth++;
      if (x.t === 'op' && (x.v === ')' || x.v === ']' || x.v === '}')) { if (depth === 0 && x.v === close) return; depth--; }
      p++;
    }
  }

  function trailers(e) {
    const start = p;
    for (;;) {
      if (eat('op', '.')) {
        const n = eat('name');
        e = { k: 'attr', value: e, attr: n ? n.v : '', text: `${e.text}.${n ? n.v : ''}` };
      } else if (is('op', '(')) {
        const open = p;
        p++;
        const args = [], kwargs = {};
        const order = [];
        while (!is('op', ')') && !is('end')) {
          if (is('name') && peek(1).t === 'op' && peek(1).v === '=' ) {
            const k = tokens[p].v;
            p += 2;
            kwargs[k] = expr();
            order.push(k);
          } else args.push(expr());
          if (is('name', 'for')) { skipTo(')'); break; }
          if (!eat('op', ',')) { if (!is('op', ')')) skipTo(')'); break; }
        }
        eat('op', ')');
        e = { k: 'call', func: e, args, kwargs, order, text: `${e.text}${textOf(open, p)}` };
      } else if (is('op', '[')) {
        const open = p;
        skipBalanced();
        e = { k: 'other', base: e, text: `${e.text}${textOf(open, p)}` };
      } else break;
    }
    void start;
    return e;
  }

  const unary = () => {
    const line = peek().line;
    const e = trailers(atom());
    if (e && e.line === undefined) e.line = line;
    return e;
  };
  const BIN = new Set(['+', '-', '*', '/', '//', '%', '**', '|', '&', '^', '<<', '>>', '==', '!=', '<', '>', '<=', '>=', '@']);
  function expr() {
    const start = p;
    const line = peek().line;
    let e = unary();
    let joined = false;
    for (;;) {
      if (is('op') && BIN.has(peek().v)) { p++; unary(); joined = true; continue; }
      if (is('name', 'and') || is('name', 'or') || is('name', 'in') || is('name', 'is') || (is('name', 'not') && peek(1).v === 'in')) { p++; if (is('name', 'not') || is('name', 'in')) p++; unary(); joined = true; continue; }
      if (is('name', 'if')) { p++; expr(); if (eat('name', 'else')) expr(); joined = true; continue; }
      break;
    }
    return joined ? { k: 'other', first: e, text: textOf(start, p), line } : e;
  }

  // ── Statements ──
  function skipLine() { while (!is('newline') && !is('end')) { if (is('op') && OPEN[peek().v]) skipBalanced(); else p++; } eat('newline'); }
  function skipBlock() {
    // after "…:" — either a simple statement on the same line or an indented block
    if (!is('newline')) { skipLine(); return; }
    eat('newline');
    if (!eat('indent')) return;
    let depth = 1;
    while (depth > 0 && !is('end')) { const x = tokens[p++]; if (x.t === 'indent') depth++; else if (x.t === 'dedent') depth--; }
  }

  // Statements of a block (module or class body) until its dedent.
  function block(inClass) {
    const out = [];
    let decorators = [];
    while (!is('end') && !is('dedent')) {
      if (eat('newline')) continue;
      const x = peek();
      const line = x.line;
      if (x.t === 'op' && x.v === '@') { p++; const d = expr(); decorators.push(d.text); eat('newline'); continue; }
      if (x.t === 'name' && x.v === 'class') {
        p++;
        const name = eat('name')?.v || '?';
        const bases = [], keywords = {};
        if (is('op', '(')) {
          p++;
          while (!is('op', ')') && !is('end')) {
            if (is('name') && peek(1).v === '=') { const k = tokens[p].v; p += 2; keywords[k] = expr(); } else bases.push(expr());
            if (!eat('op', ',')) break;
          }
          eat('op', ')');
        }
        eat('op', ':');
        let body = [];
        let doc = null;
        if (eat('newline') && eat('indent')) {
          body = block(true);
          eat('dedent');
          if (body[0]?.k === 'expr' && body[0].value.k === 'str') doc = body[0].value.value;
        } else skipLine();
        out.push({ k: 'class', name, bases, keywords, body, doc, line, decorators });
        decorators = [];
        continue;
      }
      if (x.t === 'name' && (x.v === 'def' || (x.v === 'async' && peek(1).v === 'def'))) {
        if (x.v === 'async') p++;
        p++;
        const name = eat('name')?.v || '?';
        const withBody = opts.bodies && !inClass;
        const params = [];
        if (withBody && eat('op', '(')) {
          while (!is('op', ')') && !is('end')) {
            if (eat('op', '*') || eat('op', '**') || eat('op', '/')) { if (eat('op', ',')) continue; if (is('op', ')')) break; }
            const n = eat('name');
            if (!n) { if (is('op') && OPEN[peek().v]) skipBalanced(); else p++; continue; }
            const param = { name: n.v, default: null };
            if (eat('op', ':')) expr();
            if (eat('op', '=')) param.default = expr();
            params.push(param);
            if (!eat('op', ',')) break;
          }
          eat('op', ')');
        }
        while (!is('op', ':') && !is('end') && !is('newline')) { if (is('op') && OPEN[peek().v]) skipBalanced(); else p++; }
        eat('op', ':');
        if (withBody && is('newline')) {
          eat('newline');
          let body = [];
          if (eat('indent')) { body = block(false); eat('dedent'); }
          out.push({ k: 'def', name, line, decorators, params, body });
        } else {
          skipBlock();
          out.push({ k: 'def', name, line, decorators });
        }
        decorators = [];
        continue;
      }
      if (x.t === 'name' && (x.v === 'import' || x.v === 'from')) {
        const imp = { k: 'import', line, from: null, names: [] };
        if (x.v === 'from') {
          p++;
          let mod = '';
          while (is('op', '.') || is('op', '...')) mod += tokens[p++].v;
          while (is('name') && peek().v !== 'import') { mod += tokens[p++].v; if (eat('op', '.')) mod += '.'; }
          imp.from = mod;
          eat('name', 'import');
          const paren = eat('op', '(');
          while (!is('newline') && !is('end') && !is('op', ')')) {
            const n = eat('name') || eat('op', '*');
            if (!n) { p++; continue; }
            let alias = n.v;
            if (eat('name', 'as')) alias = eat('name')?.v || alias;
            imp.names.push({ name: n.v, alias });
            eat('op', ',');
            if (paren) while (eat('newline')) {}
          }
          if (paren) eat('op', ')');
        } else {
          p++;
          while (!is('newline') && !is('end')) {
            let mod = eat('name')?.v || '';
            while (eat('op', '.')) mod += `.${eat('name')?.v || ''}`;
            let alias = mod.split('.')[0];
            if (eat('name', 'as')) alias = eat('name')?.v || alias;
            imp.names.push({ name: mod, alias, module: true });
            if (!eat('op', ',')) break;
          }
        }
        skipLine();
        out.push(imp);
        continue;
      }
      // Compound statements at module level (if, try, with, for, while): read their blocks too,
      // so guarded imports and classes are found.
      if (opts.bodies && !inClass && x.t === 'name' && (x.v === 'with' || x.v === 'for')) {
        p++;
        let node;
        if (x.v === 'with') {
          const items = [];
          for (;;) {
            const value = expr();
            let alias = null;
            if (eat('name', 'as')) { const a = unary(); alias = a.k === 'name' ? a.id : a.text; }
            items.push({ value, alias });
            if (!eat('op', ',')) break;
          }
          node = { k: 'with', items, line };
        } else {
          const targets = [];
          do {
            const t = unary();
            if (t.k === 'name') targets.push(t.id);
            else if (t.k === 'tuple' || t.k === 'list') targets.push(t.items.map(i => (i.k === 'name' ? i.id : null)));
            else targets.push(null);
          } while (eat('op', ','));
          eat('name', 'in');
          node = { k: 'for', targets, iter: expr(), line };
        }
        while (!is('op', ':') && !is('end') && !is('newline')) { if (is('op') && OPEN[peek().v]) skipBalanced(); else p++; }
        eat('op', ':');
        node.body = [];
        if (is('newline')) { eat('newline'); if (eat('indent')) { node.body = block(false); eat('dedent'); } }
        else { const value = expr(); skipLine(); node.body.push({ k: 'expr', value, line }); }
        out.push(node);
        continue;
      }
      if (x.t === 'name' && ['if', 'elif', 'else', 'try', 'except', 'finally', 'with', 'for', 'while'].includes(x.v)) {
        while (!is('op', ':') && !is('end') && !is('newline')) { if (is('op') && OPEN[peek().v]) skipBalanced(); else p++; }
        eat('op', ':');
        if (inClass) { skipBlock(); continue; }
        if (!is('newline')) { skipLine(); continue; }
        eat('newline');
        if (eat('indent')) { out.push(...block(false)); eat('dedent'); }
        continue;
      }
      if (x.t === 'name' && KEYWORDS.has(x.v) && !['None', 'True', 'False', 'not', 'lambda'].includes(x.v)) { skipLine(); continue; }
      // Assignment, annotated assignment or a bare expression.
      const start = p;
      const target = expr();
      if (is('op', ':') && target.k === 'name') {
        p++;
        const annotation = expr();
        const value = eat('op', '=') ? expr() : null;
        skipLine();
        out.push({ k: 'assign', targets: [target.id], value, annotation: annotation.text, line });
        continue;
      }
      if (is('op', '=') || is('op', ',')) {
        const targets = [target];
        while (eat('op', ',')) targets.push(expr());
        if (eat('op', '=')) {
          let value = expr();
          if (is('op', ',')) { const items = [value]; while (eat('op', ',')) { if (is('newline')) break; items.push(expr()); } value = { k: 'tuple', items, text: items.map(v => v.text).join(', ') }; }
          while (eat('op', '=')) value = expr(); // a = b = value
          skipLine();
          out.push({ k: 'assign', targets: targets.map(t => (t.k === 'name' ? t.id : t.text)), value, line });
          continue;
        }
      }
      if (p === start) p++;
      skipLine();
      out.push({ k: 'expr', value: target, line });
    }
    return out;
  }

  return { block: () => block(false) };
}

function parsePython(src, opts = {}) {
  try {
    return { body: parser(tokenize(src), opts).block(), error: null };
  } catch (e) {
    return { body: [], error: e.message };
  }
}

// Helpers for reading expression trees.
const lastName = e => (e?.k === 'name' ? e.id : e?.k === 'attr' ? e.attr : e?.k === 'call' ? lastName(e.func) : null);
const literal = e => {
  if (!e) return undefined;
  if (e.k === 'str' || e.k === 'num' || e.k === 'const') return e.value;
  if (e.k === 'list' || e.k === 'tuple') return e.items.map(literal);
  if (e.k === 'dict') return Object.fromEntries(e.items.filter(([k]) => k && (k.k === 'str' || k.k === 'num')).map(([k, v]) => [k.value, literal(v)]));
  if (e.k === 'call' && ['_', 'gettext', 'gettext_lazy', 'ugettext', 'ugettext_lazy', 'pgettext_lazy'].includes(lastName(e.func)) && e.args[0]) return literal(e.args[e.args.length - 1]);
  return undefined;
};

module.exports = { tokenize, parsePython, lastName, literal };
