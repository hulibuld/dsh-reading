// 独立验证：不经 DSH 进程，直接拿 store + createHandler 起临时端口，
// 检查扫描版 PDF 的章节 html 与页图路由是否真能出图。
import http from 'node:http';
import { LibraryStore } from '../lib/store.js';
import { createHandler } from '../lib/routes.js';

const HASH16 = 'c527ff4d8dd4853f';
const store = new LibraryStore({});
await store.init();
const handler = createHandler({ store });
const server = http.createServer(handler);
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}/api/dsh-reading`;

const get = (p) =>
  new Promise((resolve) => {
    http.get(base + p, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
  });

const meta = JSON.parse((await get(`/book.meta?book=${HASH16}`)).body.toString());
console.log('meta.pdfScan:', meta.value?.pdfScan, '| pages:', meta.value?.pdfPages, '| conv:', meta.value?.converterVersion);

const ch = await get(`/chapter?book=${HASH16}&href=text%2Fch001.xhtml`);
console.log('chapter status', ch.status, 'bytes', ch.body.length, 'type', ch.headers['content-type']);
const html = ch.body.toString();
const imgSrcs = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
console.log('img count in ch1:', imgSrcs.length, '| first:', imgSrcs[0]);
const toc = await get(`/toc?book=${HASH16}`);
console.log('toc status', toc.status);

for (const src of imgSrcs.slice(0, 2)) {
  const u = new URL(src, `http://127.0.0.1:${port}`);
  const r = await new Promise((resolve) => {
    http.get(u, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
  });
  console.log('IMG', u.pathname + u.search);
  console.log('   ->', r.status, r.headers['content-type'], r.body.length + 'B', 'head=' + r.body.subarray(0, 2).toString('hex'));
}
const bad = await get(`/pdfpage?book=${HASH16}&page=999`);
console.log('out-of-range:', bad.status, bad.body.toString().slice(0, 120));
server.close();
