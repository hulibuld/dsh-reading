// 把「整页图 + OCR 行」组装成一本可读可搜的 EPUB。
// 用法: node .qa/build-epub.mjs <pagesDir> <ocr.jsonl> <out.epub>
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { writeZip } from '../lib/zip.js';

const [pagesDir, ocrPath, outPath] = process.argv.slice(2);
const PER = 10;
const TITLE = '用美国小孩的方法学英文：一本神奇瞬间图解单词书（图文对照·可搜索）';
const AUTHOR = '三志社英语研究会 / 著　郑春美 / 译';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ocr = new Map();
for (const line of readFileSync(ocrPath, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const rec = JSON.parse(line);
  ocr.set(rec.page, rec.lines.map((l) => l.t));
}
const imgs = readdirSync(pagesDir).filter((f) => /^p\d{3}\.jpg$/.test(f)).sort();
const pages = imgs.map((f) => Number(f.slice(1, 4)));
const total = pages.length;

const chapters = [];
for (let start = 0; start < total; start += PER) {
  const slice = pages.slice(start, start + PER);
  const label = slice.length === 1 ? `第 ${slice[0]} 页` : `第 ${slice[0]}–${slice[slice.length - 1]} 页`;
  chapters.push({ label, pages: slice });
}

const STYLE = `body{line-height:1.55;font-family:-apple-system,"PingFang SC","Songti SC",serif;}
h2{font-size:1.15em;margin:1.1em 0 .6em;}
.page{margin:0 0 1.4em;}
.page img{display:block;width:100%;height:auto;margin:0 auto .3em;}
.pgno{font-size:.78em;color:#888;text-align:center;margin:0 0 .6em;}
.ln{margin:.08em 0;}`;

const xhtml = (title, body) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><meta charset="utf-8"/><title>${esc(title)}</title><style>${STYLE}</style></head>
<body>${body}</body>
</html>`;

const entries = [];
entries.push({ name: 'mimetype', data: 'application/epub+zip' });
entries.push({
  name: 'META-INF/container.xml',
  data: `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
});

const manifestItems = [];
const spineItems = [];
const navLis = [];

chapters.forEach((ch, i) => {
  const id = `ch${String(i + 1).padStart(3, '0')}`;
  const href = `text/${id}.xhtml`;
  let body = `<h2>${esc(ch.label)}</h2>`;
  for (const p of ch.pages) {
    body += `<div class="page"><img src="../images/p${String(p).padStart(3, '0')}.jpg" alt="第 ${p} 页"/>`;
    body += `<p class="pgno">第 ${p} 页</p>`;
    for (const t of ocr.get(p) ?? []) body += `<p class="ln">${esc(t)}</p>`;
    body += `</div>`;
  }
  entries.push({ name: `OEBPS/${href}`, data: xhtml(ch.label, body) });
  manifestItems.push(`<item id="${id}" href="${href}" media-type="application/xhtml+xml"/>`);
  spineItems.push(`<itemref idref="${id}"/>`);
  navLis.push(`<li><a href="${href}">${esc(ch.label)}</a></li>`);
});

for (const p of pages) {
  const f = `p${String(p).padStart(3, '0')}.jpg`;
  entries.push({ name: `OEBPS/images/${f}`, data: readFileSync(`${pagesDir}/${f}`) });
  manifestItems.push(`<item id="img${p}" href="images/${f}" media-type="image/jpeg"${p === 1 ? ' properties="cover-image"' : ''}/>`);
}

const navBody = `<nav epub:type="toc" id="toc"><h2>目录</h2><ol>${navLis.join('')}</ol></nav>`;
entries.push({ name: 'OEBPS/nav.xhtml', data: xhtml('目录', navBody) });
manifestItems.push(`<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`);

const ncxPoints = chapters
  .map((ch, i) => {
    const href = `text/ch${String(i + 1).padStart(3, '0')}.xhtml`;
    return `<navPoint id="np${i + 1}" playOrder="${i + 1}"><navLabel><text>${esc(ch.label)}</text></navLabel><content src="${href}"/></navPoint>`;
  })
  .join('');
entries.push({
  name: 'OEBPS/toc.ncx',
  data: `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="urn:dsh-reading:ocr-usa-kids"/><meta name="dtb:depth" content="1"/></head>
<docTitle><text>${esc(TITLE)}</text></docTitle>
<navMap>${ncxPoints}</navMap></ncx>`,
});
manifestItems.push(`<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`);

const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bid">urn:dsh-reading:ocr-usa-kids</dc:identifier>
<dc:title>${esc(TITLE)}</dc:title>
<dc:creator>${esc(AUTHOR)}</dc:creator>
<dc:language>zh-CN</dc:language>
<meta name="dcterms:modified">2026-11-28T00:00:00Z</meta>
</metadata>
<manifest>${manifestItems.join('')}</manifest>
<spine toc="ncx">${spineItems.join('')}</spine>
</package>`;
entries.push({ name: 'OEBPS/content.opf', data: opf });

const bytes = writeZip(entries);
writeFileSync(outPath, bytes);
console.log(`wrote ${outPath} ${(bytes.length / 1048576).toFixed(1)} MB, chapters=${chapters.length}, pages=${total}, sha=${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}`);
