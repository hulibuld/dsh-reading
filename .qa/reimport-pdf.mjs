// 对已导入的扫描件旧 meta 补 pdfScan 旗（幂等：同字节不重写 book.pdf）。
import { readFileSync } from 'node:fs';
import { LibraryStore } from '../lib/store.js';
const file = process.argv[2];
const store = new LibraryStore({});
await store.init();
const t = Date.now();
const r = await store.importBook({ filename: file.split('/').pop(), dataBase64: readFileSync(file).toString('base64') });
console.log('reimport', Date.now() - t, 'ms');
console.log('hash:', r.bookHash);
console.log('pdfScan:', r.meta.pdfScan, '| pages:', r.meta.pdfScanPageCount, '| spine:', r.meta.spine.length, '| conv:', r.meta.converterVersion, '| toc:', r.meta.tocSource);
