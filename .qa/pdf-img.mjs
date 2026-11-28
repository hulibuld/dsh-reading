import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { PdfDocument } from '../lib/pdf.js';
const doc = new PdfDocument(readFileSync(process.argv[2]));
doc.load();
const pages = doc.pages();
mkdirSync('.qa/imgs', { recursive: true });
for (const pageNo of process.argv.slice(3).map(Number)) {
  const page = pages[pageNo - 1];
  const res = doc.resolve(page.resources);
  const xo = doc.resolve(res.get('XObject'));
  if (!(xo instanceof Map)) { console.log(pageNo, 'no xobject'); continue; }
  for (const [k, v] of xo.entries()) {
    const obj = doc.resolve(v);
    if (!obj || obj.t !== 'stream') continue;
    const d = obj.dict;
    const filter = d.get('Filter');
    const w = d.get('Width'), h = d.get('Height'), bpc = d.get('BitsPerComponent');
    const cs = d.get('ColorSpace');
    const raw = doc.rawStreamBytes(obj);
    const f = filter && filter.t === 'name' ? filter.v : JSON.stringify(filter);
    const csName = cs && cs.t === 'name' ? cs.v : (Array.isArray(cs) ? cs.map(x=>x.t==='name'?x.v:x).join('/') : String(cs));
    console.log(`page ${pageNo} ${k}: ${w}x${h} bpc=${bpc} cs=${csName} filter=${f} rawBytes=${raw.length}`);
    if (f === 'DCTDecode') { writeFileSync(`.qa/imgs/p${pageNo}-${k}.jpg`, raw); }
  }
}
