import { readFileSync } from 'node:fs';
import { extractPdfText } from '../lib/pdf.js';
const r = extractPdfText(readFileSync(process.argv[2]));
let shown = 0;
for (const p of r.pages) {
  if ((p.text||'').trim().length > 0) {
    console.log('=== page', p.page, 'len', p.text.length);
    console.log(JSON.stringify(p.text.slice(0, 400)));
    if (++shown >= 12) break;
  }
}
console.log('pages with text:', r.pages.filter(p=>(p.text||'').trim()).length, '/', r.pages.length);
