// Removes comments from source files without touching anything else.
import { createRequire } from 'node:module';

/** @param {string} mainRepo where @babel/parser is installed (frontend/node_modules) */
export function makeStripper(mainRepo) {
  const { parse } = createRequire(`${mainRepo}/frontend/package.json`)('@babel/parser');
  const keep = /@vite-ignore|@__PURE__|#__PURE__/;

  /** Cuts [start, end), and the whole line when nothing else is on it. */
  function cut(code, spans) {
    let out = code;
    for (const [start, end] of spans.sort((a, b) => b[0] - a[0])) {
      const lineStart = out.lastIndexOf('\n', start - 1) + 1;
      let lineEnd = out.indexOf('\n', end);
      if (lineEnd < 0) lineEnd = out.length;
      const before = out.slice(lineStart, start);
      const after = out.slice(end, lineEnd);
      if (!before.trim() && !after.trim()) {
        let from = lineStart;
        const to = Math.min(out.length, lineEnd + 1);
        // A blank line on both sides would leave two in a row.
        const prevBlank = /(^|\n)[ \t]*\n$/.test(out.slice(0, from)) || from === 0;
        const nextBlank = /^[ \t]*(\n|$)/.test(out.slice(to));
        if (prevBlank && nextBlank) from = from === 0 ? 0 : out.lastIndexOf('\n', from - 2) + 1;
        out = out.slice(0, from) + out.slice(to);
      } else if (!after.trim()) out = out.slice(0, lineStart) + before.trimEnd() + out.slice(lineEnd);
      else out = out.slice(0, start) + out.slice(end);
    }
    return `${out.replace(/^\n+/, '').trimEnd()}\n`;
  }

  function stripJs(code) {
    const shebang = code.match(/^#!.*\n/)?.[0] || '';
    const ast = parse(code, { sourceType: 'module', plugins: ['jsx'], errorRecovery: false, attachComment: false });
    const holders = []; // {/* comment */} in JSX goes with its braces
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (node.type === 'JSXExpressionContainer' && node.expression?.type === 'JSXEmptyExpression') holders.push([node.start, node.end]);
      for (const k of Object.keys(node)) if (k !== 'loc' && k !== 'comments' && k !== 'tokens') walk(node[k]);
    };
    walk(ast.program);
    const inHolder = (c) => holders.some(([s, e]) => c.start >= s && c.end <= e);
    const spans = [...holders, ...ast.comments.filter(c => !keep.test(c.value) && !inHolder(c)).map(c => [c.start, c.end])];
    const out = cut(code, spans);
    parse(out, { sourceType: 'module', plugins: ['jsx'] }); // still valid
    return shebang && !out.startsWith('#!') ? shebang + out : out;
  }

  const byRegex = (re) => (code) => cut(code, [...code.matchAll(re)].map(m => [m.index, m.index + m[0].length]));
  const stripCss = byRegex(/\/\*[\s\S]*?\*\//g);
  const stripHtml = byRegex(/<!--[\s\S]*?-->/g);

  return (path, code) => {
    if (/\.(js|jsx|mjs)$/.test(path)) return stripJs(code);
    if (/\.css$/.test(path)) return stripCss(code);
    if (/\.(html|xml|svg)$/.test(path)) return stripHtml(code);
    return code;
  };
}
