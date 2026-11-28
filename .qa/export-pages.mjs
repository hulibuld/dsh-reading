// 把扫描版 PDF 每页的整页图导出成 JPEG，供 OCR 与后续「图片页」模式复用。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { PdfDocument } from '../lib/pdf.js';

const pdfPath = process.argv[2];
const outDir = process.argv[3] || '.qa/pages';
const doc = new PdfDocument(readFileSync(pdfPath));
doc.load();
const pages = doc.pages();
mkdirSync(outDir, { recursive: true });
const manifest = [];

function jpegBytes(streamObj) {
  const raw = doc.rawStreamBytes(streamObj);
  const fv = streamObj.dict.get('Filter');
  const filters = fv && fv.t === 'name' ? [fv.v] : Array.isArray(fv) ? fv.map((x) => x && x.v) : [];
  let data = raw;
  for (const f of filters) {
    if (/^DCT/i.test(f)) break;          // 到这里已经是 JPEG
    if (/^FlateDecode$/i.test(f)) { data = inflateSync(data); continue; }
    return null;                          // 其他编码暂不支持
  }
  return Buffer.from(data);
}

for (let i = 0; i < pages.length; i += 1) {
  const page = pages[i];
  const res = doc.resolve(page.resources);
  const xo = res && res.get ? doc.resolve(res.get('XObject')) : null;
  let best = null;
  if (xo instanceof Map) {
    for (const [, v] of xo.entries()) {
      const obj = doc.resolve(v);
      if (!obj || obj.t !== 'stream') continue;
      const w = obj.dict.get('Width') || 0;
      const h = obj.dict.get('Height') || 0;
      if (w * h < 200000) continue;       // 只要整页大图，跳过小图标
      if (!best || w * h > best.w * best.h) best = { obj, w, h };
    }
  }
  if (!best) { manifest.push({ page: i + 1, file: null }); continue; }
  const bytes = jpegBytes(best.obj);
  const file = `p${String(i + 1).padStart(3, '0')}.jpg`;
  if (bytes && bytes.length > 1000) writeFileSync(`${outDir}/${file}`, bytes);
  manifest.push({ page: i + 1, file: bytes ? file : null, w: best.w, h: best.h });
}
writeFileSync(`${outDir}/manifest.json`, JSON.stringify(manifest, null, 0));
const ok = manifest.filter((m) => m.file).length;
console.log(`exported ${ok}/${manifest.length} pages -> ${outDir}`);
