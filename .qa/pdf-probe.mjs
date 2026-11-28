import { readFileSync } from 'node:fs';
import { extractPdfText } from '../lib/pdf.js';

const file = process.argv[2];
const buf = readFileSync(file);
const t0 = Date.now();
const r = extractPdfText(buf);
console.log('pages:', r.pages.length, 'chars:', r.chars, 'unmapped:', r.unmapped, 'failed:', r.failedPages, 'ms:', Date.now() - t0);
for (let i = 0; i < Math.min(3, r.pages.length); i++) {
  const p = r.pages[i];
  console.log('--- page', p.page, 'paragraphs:', p.paragraphs.length, 'textlen:', (p.text||'').length);
  console.log(JSON.stringify((p.text||'').slice(0, 800)));
}
