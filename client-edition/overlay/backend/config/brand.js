// The company this site belongs to. Everything comes from brand.config.json in
// the project folder, which the website reads as well.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const FILES = [path.join(here, '../../brand.config.json'), path.join(here, '../brand.config.json')];

function read() {
  const file = FILES.find(f => fs.existsSync(f));
  if (!file) {
    console.warn('[brand] brand.config.json was not found next to the backend folder. Default names are used.');
    return {};
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    console.error(`[brand] ${file} is not valid JSON: ${err.message}`);
    return {};
  }
}

const config = read();

export const brand = {
  name: config.name || 'Careers',
  supportEmail: config.supportEmail || '',
  primaryColor: /^#[0-9a-f]{6}$/i.test(config.primaryColor || '') ? config.primaryColor : '#1F3AE0',
  logo: config.logo || '',
};
