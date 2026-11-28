import { readFileSync } from 'node:fs';
import { PdfDocument } from '../lib/pdf.js';

const doc = new PdfDocument(readFileSync(process.argv[2]));
doc.load();
const pages = doc.pages();
console.log('pages', pages.length);
const name = (v) => (v && v.t === 'name' ? v.v : v);
const entriesOf = (d) => (d instanceof Map ? [...d.entries()] : []);

function show(pageNo) {
  const page = pages[pageNo - 1];
  if (!page) return;
  const res = doc.resolve(page.resources);
  const fonts = doc.resolve(res && res.get ? res.get('Font') : null);
  console.log(`\n=== page ${pageNo}`);
  for (const [k, v] of entriesOf(fonts)) {
    const f = doc.resolve(v);
    if (!f || !f.get) continue;
    const sub = name(doc.resolve(f.get('Subtype')));
    const enc = doc.resolve(f.get('Encoding'));
    const encDesc = enc && enc.t === 'name' ? enc.v : (enc && typeof enc.get === 'function' ? [...entriesOf(enc)].map(([kk,vv])=>`${kk}=${name(doc.resolve(vv))}`).join(',') : enc ? JSON.stringify(enc) : null);
    const tu = f.get('ToUnicode');
    let descInfo = '';
    const desc = doc.resolve(f.get('DescendantFonts'));
    if (Array.isArray(desc) && desc.length) {
      const d0 = doc.resolve(desc[0]);
      descInfo = ' BaseFont=' + name(doc.resolve(d0.get('BaseFont'))) + ' Sub=' + name(doc.resolve(d0.get('Subtype'))) + ' CIDToGID=' + JSON.stringify(name(doc.resolve(d0.get('CIDToGIDMap'))));
      const fd = doc.resolve(d0.get('FontDescriptor'));
      if (fd && fd.get) descInfo += ' FontFile=' + ((fd.get('FontFile')||fd.get('FontFile2')||fd.get('FontFile3')) ? 'yes' : 'no');
    } else {
      descInfo = ' BaseFont=' + name(doc.resolve(f.get('BaseFont')));
      const fd = doc.resolve(f.get('FontDescriptor'));
      if (fd && fd.get) descInfo += ' FontFile=' + ((fd.get('FontFile')||fd.get('FontFile2')||fd.get('FontFile3')) ? 'yes' : 'no');
    }
    console.log(`  ${k}: Subtype=${sub} Encoding=${JSON.stringify(encDesc)} ToUnicode=${tu?'yes':'NO'}${descInfo}`);
  }
  const content = doc.pageContent(page);
  if (content) {
    const s = content.toString('latin1');
    const count = (re) => (s.match(re) || []).length;
    console.log(`  content ${content.length}B: Tj=${count(/\bTj\b/g)} TJ=${count(/\bTJ\b/g)} Do=${count(/\bDo\b/g)} BT=${count(/\bBT\b/g)}`);
    console.log('  head:', JSON.stringify(s.slice(0, 400)));
  } else console.log('  no content');
}
for (const p of process.argv.slice(3).map(Number)) show(p);
