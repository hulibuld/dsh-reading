import { readFileSync } from 'node:fs';
import { LibraryStore } from '../lib/store.js';

const file = process.argv[2];
const buf = readFileSync(file);
const store = new LibraryStore({});
await store.init();
const t = Date.now();
const r = await store.importBook({ filename: file.split('/').pop(), dataBase64: buf.toString('base64') });
console.log('imported in', Date.now() - t, 'ms');
console.log('bookHash:', r.bookHash);
console.log(JSON.stringify({ title: r.meta.title, format: r.meta.format, spine: r.meta.spine.length, tocSource: r.meta.tocSource, size: r.meta.fileSize }, null, 1));
