// Minimal dependency-free XML reader, sufficient for ISO 20022 bank statements (CAMT).
// Namespace prefixes are stripped so callers match on local names.

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}

const local = (n) => n.slice(n.indexOf(':') + 1);

function parseAttrs(s) {
  const out = {};
  const re = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(s || ''))) out[local(m[1])] = decode(m[2] ?? m[3] ?? '');
  return out;
}

export function parseXml(src) {
  const root = { name: '#root', children: [], attrs: {}, text: '' };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/\s*([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) {
      const name = local(m[2]);
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === name) { stack.length = i; break; }
      }
    } else if (m[3]) {
      const node = { name: local(m[3]), children: [], attrs: parseAttrs(m[4]), text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6] !== undefined) top.text += decode(m[6]);
  }
  return root;
}

export function child(node, name) {
  return node?.children.find((c) => c.name === name) || null;
}

export function path(node, p) {
  let n = node;
  for (const part of p.split('/')) {
    n = child(n, part);
    if (!n) return null;
  }
  return n;
}

export function all(node, name, out = []) {
  if (!node) return out;
  for (const c of node.children) {
    if (c.name === name) out.push(c);
    all(c, name, out);
  }
  return out;
}

export function first(node, name) {
  if (!node) return null;
  for (const c of node.children) {
    if (c.name === name) return c;
    const f = first(c, name);
    if (f) return f;
  }
  return null;
}

export const text = (node) => (node ? node.text.trim() : '');
