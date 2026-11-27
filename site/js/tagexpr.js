import { normTag } from './util.js';

// Tag filter expressions, e.g. "(lebensmittel oder restaurant) und nicht urlaub".
// Operators (case-insensitive): und/and/&/&&/+   oder/or/|/||/,   nicht/not/ohne/!
// Precedence: nicht > und > oder. Two tags side by side mean "und".
// "urlaub*" matches every tag starting with "urlaub"; "*" alone means "has any tag".

const OPS = {
  und: 'AND', and: 'AND', '&': 'AND', '&&': 'AND', '+': 'AND',
  oder: 'OR', or: 'OR', '|': 'OR', '||': 'OR', ',': 'OR',
  nicht: 'NOT', not: 'NOT', ohne: 'NOT', '!': 'NOT',
};
const OP_NAME = { AND: 'und', OR: 'oder', NOT: 'nicht' };

export function tokenize(src) {
  const out = [];
  const re = /\s*(\(|\)|&&|\|\||[&|,+!]|#?[\p{L}\p{N}_\-.*]+)/uy;
  let i = 0;
  while (i < src.length) {
    if (/^\s*$/.test(src.slice(i))) break;
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) throw new Error(`Unerwartetes Zeichen „${src.slice(i).trim()[0]}“`);
    i = re.lastIndex;
    const tok = m[1];
    const low = tok.toLowerCase();
    if (tok === '(' || tok === ')') out.push({ t: tok });
    else if (OPS[low]) out.push({ t: OPS[low], raw: tok });
    else {
      const v = tok.replace(/^#/, '').endsWith('*') ? normTag(tok.replace(/^#/, '').slice(0, -1)) + '*' : normTag(tok);
      if (!v) throw new Error(`Ungültiger Tag „${tok}“`);
      out.push({ t: 'TAG', v });
    }
  }
  return out;
}

export function parseTagExpr(src) {
  const toks = tokenize(String(src || ''));
  if (!toks.length) return null;
  let p = 0;
  const peek = () => toks[p];
  const startsOperand = (t) => t && (t.t === 'TAG' || t.t === '(' || t.t === 'NOT');

  function orExpr() {
    const parts = [andExpr()];
    while (peek()?.t === 'OR') { p++; parts.push(andExpr()); }
    return parts.length === 1 ? parts[0] : { op: 'or', a: parts };
  }
  function andExpr() {
    const parts = [unary()];
    while (peek() && (peek().t === 'AND' || startsOperand(peek()))) {
      if (peek().t === 'AND') p++;
      parts.push(unary());
    }
    return parts.length === 1 ? parts[0] : { op: 'and', a: parts };
  }
  function unary() {
    if (peek()?.t === 'NOT') { p++; return { op: 'not', a: unary() }; }
    return atom();
  }
  function atom() {
    const t = toks[p++];
    if (!t) throw new Error('Ausdruck endet unerwartet – fehlt ein Tag?');
    if (t.t === 'TAG') return { op: 'tag', v: t.v };
    if (t.t === '(') {
      const e = orExpr();
      if (toks[p++]?.t !== ')') throw new Error('Schließende Klammer „)“ fehlt');
      return e;
    }
    if (t.t === ')') throw new Error('Klammer „)“ ohne passende „(“');
    throw new Error(`„${t.raw || OP_NAME[t.t]}“ an dieser Stelle erwartet einen Tag davor`);
  }

  const ast = orExpr();
  if (p < toks.length) throw new Error(toks[p].t === ')' ? 'Klammer „)“ ohne passende „(“' : 'Ausdruck nicht vollständig lesbar');
  return ast;
}

export function evalTagExpr(node, tags) {
  if (!node) return true;
  switch (node.op) {
    case 'tag':
      if (node.v === '*') return tags.length > 0;
      if (node.v.endsWith('*')) { const pre = node.v.slice(0, -1); return tags.some((t) => t.startsWith(pre)); }
      return tags.includes(node.v);
    case 'not': return !evalTagExpr(node.a, tags);
    case 'and': return node.a.every((x) => evalTagExpr(x, tags));
    case 'or': return node.a.some((x) => evalTagExpr(x, tags));
    default: return false;
  }
}

// Canonical text with explicit operators and the minimum of parentheses.
export function formatTagExpr(node, parent = 'or') {
  if (!node) return '';
  const rank = { or: 0, and: 1, not: 2, tag: 3 };
  let s;
  if (node.op === 'tag') s = node.v === '*' ? 'irgendein Tag' : '#' + node.v;
  else if (node.op === 'not') s = 'nicht ' + formatTagExpr(node.a, 'not');
  else s = node.a.map((x) => formatTagExpr(x, node.op)).join(node.op === 'and' ? ' und ' : ' oder ');
  return rank[node.op] < rank[parent] ? `(${s})` : s;
}

export function tagsOf(node, out = new Set()) {
  if (!node) return out;
  if (node.op === 'tag') out.add(node.v);
  else if (node.op === 'not') tagsOf(node.a, out);
  else node.a.forEach((x) => tagsOf(x, out));
  return out;
}

// Never throws: returns a predicate plus an error message for the UI.
export function compileTagFilter(src) {
  try {
    const ast = parseTagExpr(src);
    return { ok: true, ast, text: formatTagExpr(ast), test: (tags) => evalTagExpr(ast, tags || []) };
  } catch (e) {
    return { ok: false, error: e.message, test: () => true };
  }
}
