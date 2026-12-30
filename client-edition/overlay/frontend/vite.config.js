import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(here, 'dist');

/** Name, colour and logo of your company: brand.config.json in the project folder. */
function readBrand() {
  const file = [path.join(here, '../brand.config.json'), path.join(here, 'brand.config.json')].find(f => fs.existsSync(f));
  if (!file) throw new Error('brand.config.json was not found. It belongs in the project folder, next to "frontend".');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Fills the %BRAND_...% places in index.html. */
function brandHtml(brand) {
  const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const section = brand.sectionName || 'Careers';
  const values = {
    NAME: brand.name,
    COLOR: brand.primaryColor || '#1F3AE0',
    TITLE: brand.seoTitle || `${section} | ${brand.name}`,
    DESCRIPTION: brand.seoDescription
      || `${section} at ${brand.name}: apply, take your assessment and follow your application in one place.`,
    ICON: brand.favicon || brand.logo || '/brand/favicon.svg',
  };
  return {
    name: 'brand-html',
    transformIndexHtml: { order: 'pre', handler: html => html.replace(/%BRAND_([A-Z]+)%/g, (all, key) => escape(values[key] ?? all)) },
  };
}

/**
 * With a base path the build goes to dist/<path>, so the files sit at the
 * address they are asked for. index.html is also kept at the top of dist,
 * where the host looks for the page of every other address.
 */
function pageAtTop(outDir) {
  return {
    name: 'page-at-top',
    apply: 'build',
    buildStart: () => fs.rmSync(DIST, { recursive: true, force: true }),
    closeBundle() {
      if (outDir !== DIST) fs.copyFileSync(path.join(outDir, 'index.html'), path.join(DIST, 'index.html'));
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, here, 'VITE_');
  const basePath = `/${String(env.VITE_BASE_PATH || '').replace(/^\/+|\/+$/g, '')}/`.replace('//', '/');
  const outDir = path.join(DIST, basePath);
  const brand = readBrand();

  return {
    base: basePath,
    define: { __BRAND__: JSON.stringify(brand) },
    plugins: [react(), brandHtml(brand), pageAtTop(path.resolve(outDir))],
    server: {
      port: 3000,
      // While developing, /api goes to the backend on this computer.
      proxy: { '/api': { target: process.env.API_URL || 'http://localhost:5000', changeOrigin: true } },
    },
    build: { outDir, emptyOutDir: true },
  };
});
