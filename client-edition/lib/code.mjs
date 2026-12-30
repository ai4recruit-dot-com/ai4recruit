// Finds what a missing or half-removed feature leaves behind.
import path from 'node:path';
import { createRequire } from 'node:module';

const isCode = (f) => /\.(js|jsx|mjs)$/.test(f);
const ENTRIES = ['backend/server.js', 'frontend/src/main.jsx', 'frontend/vite.config.js', 'frontend/tailwind.config.js',
  'frontend/postcss.config.js', 'scripts/dev.mjs'];
const GLOBALS = new Set(`process console Buffer URL URLSearchParams fetch setTimeout clearTimeout setInterval clearInterval setImmediate
  window document navigator localStorage sessionStorage Blob File FileReader FormData Image Event CustomEvent AbortController AbortSignal
  structuredClone TextEncoder TextDecoder atob btoa requestAnimationFrame cancelAnimationFrame MediaStream RTCPeerConnection RTCSessionDescription RTCIceCandidate AudioContext
  Uint8Array Uint8ClampedArray Float32Array ArrayBuffer DataView Uint32Array crypto performance alert history location Element HTMLElement Node
  DOMParser ResizeObserver IntersectionObserver MutationObserver queueMicrotask screen globalThis undefined NaN Infinity isNaN isFinite parseInt parseFloat
  Object Array String Number Boolean Symbol Math Date JSON Promise Map Set WeakMap WeakSet RegExp Error TypeError RangeError SyntaxError
  encodeURIComponent decodeURIComponent encodeURI decodeURI escape unescape Intl BigInt Proxy Reflect Function self OffscreenCanvas createImageBitmap MediaRecorder __BRAND__ arguments`.split(/\s+/));

function babel(mainRepo) {
  const need = createRequire(`${mainRepo}/frontend/package.json`);
  const traverse = need('@babel/traverse');
  return { parse: need('@babel/parser').parse, traverse: traverse.default || traverse };
}
const options = { sourceType: 'module', plugins: ['jsx'] };

/** @param {Map<string, string|Buffer>} files @returns {{problems: string[], packages: {backend: Set, frontend: Set}}} */
export function checkCode(files, mainRepo) {
  const { parse, traverse } = babel(mainRepo);
  const problems = [];
  const packages = { backend: new Set(), frontend: new Set() };
  const graph = new Map();
  for (const [file, content] of files) {
    if (!isCode(file)) continue;
    const ast = parse(String(content), options);
    const links = [];
    const seen = (source) => {
      if (source.startsWith('.')) {
        const target = path.posix.join(path.posix.dirname(file), source);
        if (files.has(target)) links.push(target);
        else problems.push(`${file}: imports ${source}, which is not in the ZIP`);
      } else if (!source.startsWith('node:')) {
        const name = source.split('/').slice(0, source.startsWith('@') ? 2 : 1).join('/');
        packages[file.split('/')[0]]?.add(name);
      }
    };
    traverse(ast, {
      Program(p) {
        for (const name of Object.keys(p.scope.globals)) if (!GLOBALS.has(name)) problems.push(`${file}: ${name} is not defined`);
      },
      ImportDeclaration(p) {
        seen(p.node.source.value);
        for (const s of p.node.specifiers) {
          if (s.local.name !== 'React' && !p.scope.getBinding(s.local.name)?.referenced) problems.push(`${file}: unused import ${s.local.name}`);
        }
      },
      ExportNamedDeclaration(p) { if (p.node.source) seen(p.node.source.value); },
      ExportAllDeclaration(p) { seen(p.node.source.value); },
      CallExpression(p) {
        const [arg] = p.node.arguments;
        if (p.node.callee.type === 'Import' && arg?.type === 'StringLiteral') seen(arg.value);
      },
      VariableDeclarator(p) {
        const names = p.node.id.type === 'Identifier' ? [p.node.id.name] : [];
        for (const n of names) if (!p.scope.getBinding(n)?.referenced && !p.scope.getBinding(n)?.constantViolations.length && !p.findParent(x => x.isExportNamedDeclaration())) problems.push(`${file}: unused ${n}`);
      },
      FunctionDeclaration(p) {
        const n = p.node.id?.name;
        if (n && !p.scope.parent.getBinding(n)?.referenced && !p.parentPath.isExportDeclaration()) problems.push(`${file}: unused function ${n}`);
      },
    });
    graph.set(file, { links, ast });
  }

  // Names imported that the other file does not export, and exports nobody uses.
  const exportsOf = new Map();
  for (const [file, { ast }] of graph) {
    const names = new Set();
    for (const n of ast.program.body) {
      if (n.type === 'ExportDefaultDeclaration') names.add('default');
      if (n.type !== 'ExportNamedDeclaration') continue;
      n.specifiers.forEach(s => names.add(s.exported.name));
      (n.declaration?.declarations || (n.declaration ? [n.declaration] : [])).forEach(d => d.id?.name && names.add(d.id.name));
    }
    exportsOf.set(file, names);
  }
  for (const [file, { ast }] of graph) {
    for (const n of ast.program.body) {
      if ((n.type !== 'ImportDeclaration' && n.type !== 'ExportNamedDeclaration') || !n.source?.value.startsWith('.')) continue;
      const target = path.posix.join(path.posix.dirname(file), n.source.value);
      for (const s of n.specifiers) {
        const name = s.type === 'ImportDefaultSpecifier' ? 'default' : (s.imported?.name || (n.type === 'ExportNamedDeclaration' ? s.local.name : null));
        if (name && exportsOf.has(target) && !exportsOf.get(target).has(name)) problems.push(`${file}: ${name} is not exported by ${target}`);
      }
    }
  }

  const used = new Set();
  for (const [file, { ast }] of graph) {
    traverse(ast, {
      ImportDeclaration(p) {
        const target = path.posix.join(path.posix.dirname(file), p.node.source.value);
        for (const x of p.node.specifiers) used.add(`${target}#${x.type === 'ImportSpecifier' ? x.imported.name : x.type === 'ImportDefaultSpecifier' ? 'default' : '*'}`);
      },
      CallExpression(p) { if (p.node.callee.type === 'Import') used.add(`${path.posix.join(path.posix.dirname(file), p.node.arguments[0].value || '')}#*`); },
    });
  }
  const spare = [];
  for (const [file, names] of exportsOf) for (const n of names) {
    if (n !== 'default' && !used.has(`${file}#${n}`) && !used.has(`${file}#*`)) spare.push(`${file}: ${n}`);
  }

  const reached = new Set();
  const visit = (f) => { if (reached.has(f)) return; reached.add(f); graph.get(f)?.links.forEach(visit); };
  [...ENTRIES, ...[...files.keys()].filter(f => /^backend\/scripts\//.test(f))].forEach(visit);
  for (const f of graph.keys()) if (!reached.has(f)) problems.push(`${f}: nothing uses this file`);

  // npm scripts may only start files that are in the ZIP.
  for (const f of [...files.keys()].filter(x => x.endsWith('package.json'))) {
    const scripts = JSON.parse(String(files.get(f))).scripts || {};
    for (const [name, command] of Object.entries(scripts)) {
      for (const [, target] of command.matchAll(/\bnode (?:--\S+ )*([\w./-]+\.m?js)/g)) {
        if (!files.has(path.posix.join(path.posix.dirname(f), target))) problems.push(`${f}: script "${name}" starts ${target}, which is not in the ZIP`);
      }
    }
  }
  return { problems, packages, spare };
}

/** Takes methods nobody calls out of `export const store = {...}`. */
export function dropUnusedMethods(files, file, mainRepo) {
  const { parse } = babel(mainRepo);
  let code = files.get(file);
  const removed = [];
  for (let again = true; again;) {
    again = false;
    const all = [...files].filter(([f]) => /^backend\//.test(f) && isCode(f)).map(([f, c]) => (f === file ? code : String(c))).join('\n');
    const ast = parse(code, options);
    const store = ast.program.body.flatMap(n => n.declaration?.declarations || []).find(d => d.id.name === 'store');
    const unused = store.init.properties.filter(p => p.type === 'ObjectMethod' && !new RegExp(`(store|this)\\??\\.${p.key.name}\\b`).test(all));
    for (const p of unused.reverse()) {
      let end = p.end;
      while (/[,\s]/.test(code[end])) end += 1;
      code = `${code.slice(0, code.lastIndexOf('\n', p.start) + 1)}  ${code.slice(end)}`;
      removed.push(p.key.name);
      again = true;
    }
  }
  files.set(file, code);
  return removed;
}
