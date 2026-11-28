#!/usr/bin/env node
/**
 * 扫描版 PDF「按页读图」的测试（docs/28 §4.6）。
 *
 * 全部用**合成 PDF**：手写最小 PDF 字节（`/XObject /Im0` + 一段小 JPEG），
 * 不联网、不依赖真实书。理由和 pdf_test 一样——真实扫描件几十 MB，不该进仓库。
 *
 * 覆盖：
 *   ① 两页都是整页图 → `meta.pdfScan === true`，章节数 = ceil(2/10)；
 *   ② 图片页 + 文字页混到阈值以下 → `pdfScan` 不出现，仍走老链；
 *   ③ 章节 html 里带 `/api/dsh-reading/pdfpage?book=` 与正确页号；
 *   ④ `store.scanPage` 给回的字节以 FFD8 开头、mediaType 是 image/jpeg（含
 *      `[FlateDecode, DCTDecode]` 那一页，真实书的第 6 页就是这种）；
 *   ⑤ 越界页返回 null；
 *   ⑥ 路由 404 的 code 是 `E_PDF_PAGE_NOT_FOUND`。
 *
 * 额外补的两条：小于阈值的小图标不算「整页图」；重复读同一页走缓存。
 */

import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { parsePdf, extractPdfText, pageImageObject, decodeImageBytes, PdfDocument, scanChapters } from '../lib/pdf.js'
import { LibraryStore } from '../lib/store.js'
import { createHandler, API_PREFIX } from '../lib/routes.js'
import { buildClassicPdf, streamBody } from './pdf_fixture.mjs'

/* ------------------------------------------------------------------ *
 * 造扫描件
 * ------------------------------------------------------------------ */

/**
 * 1×1 的合法 JPEG（FFD8 … FFD9）。
 * 插件只是**直通**这段字节，不解码，所以它的像素内容无关紧要；
 * 但要是真 JPEG —— 拿随便一串字节当 JPEG，测出来的「直通」就是假的。
 */
const JPEG_1PX = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a' +
    'HBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAA' +
    'AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
  'base64',
)

/**
 * 一张位图 XObject 的对象体。
 *
 * @param {Buffer} bytes 图片字节（JPEG 原字节）
 * @param {{ width: number, height: number, filters?: string[] }} options
 *   `filters` 默认 `['DCTDecode']`；`['FlateDecode', 'DCTDecode']` 就是「先压再存」
 *   的那种写法（真实扫描件里占一半）。
 */
function imageXObjectBody(bytes, { width, height, filters = ['DCTDecode'] }) {
  let raw = bytes
  if (filters[0] === 'FlateDecode') raw = zlib.deflateSync(bytes)
  const filterValue = filters.length === 1 ? `/${filters[0]}` : `[${filters.map((name) => `/${name}`).join(' ')}]`
  return Buffer.concat([
    Buffer.from(
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter ${filterValue} /Length ${raw.length} >>\nstream\n`,
      'latin1',
    ),
    raw,
    Buffer.from('\nendstream', 'latin1'),
  ])
}

/**
 * 造一本按页描述拼起来的 PDF。
 *
 * 页描述三种：
 *   - `{ image: 'dct' | 'flate' }` 整页图，没有文字层；
 *   - `{ icon: true }` 小图（72×74，低于 200000 的阈值）；
 *   - `{ text: '一段字' }` 有文字层的普通页。
 *
 * @param {Array<{ image?: 'dct'|'flate', icon?: boolean, text?: string }>} specs
 * @returns {Buffer}
 */
function buildScanPdf(specs) {
  const objects = []
  const pageNums = []
  let next = 4 // 1 catalog / 2 pages tree / 3 font
  const fontNum = 3

  for (const spec of specs) {
    const pageNum = next
    const contentNum = next + 1
    next += 2
    pageNums.push(pageNum)

    if (spec.image) {
      const imgNum = next
      next += 1
      const filters = spec.image === 'flate' ? ['FlateDecode', 'DCTDecode'] : ['DCTDecode']
      objects.push({
        n: pageNum,
        body:
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1200 1785] ` +
          `/Resources << /XObject << /Im0 ${imgNum} 0 R >> >> /Contents ${contentNum} 0 R >>`,
      })
      objects.push({ n: contentNum, body: streamBody('q 1200 0 0 1785 0 0 cm /Im0 Do Q') })
      objects.push({ n: imgNum, body: imageXObjectBody(JPEG_1PX, { width: 1200, height: 1785, filters }) })
      continue
    }

    if (spec.icon) {
      const imgNum = next
      next += 1
      objects.push({
        n: pageNum,
        body:
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
          `/Resources << /XObject << /Im0 ${imgNum} 0 R >> >> /Contents ${contentNum} 0 R >>`,
      })
      objects.push({ n: contentNum, body: streamBody('q 72 0 0 74 0 0 cm /Im0 Do Q') })
      objects.push({ n: imgNum, body: imageXObjectBody(JPEG_1PX, { width: 72, height: 74 }) })
      continue
    }

    const text = String(spec.text ?? '')
    objects.push({
      n: pageNum,
      body:
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
        `/Resources << /Font << /F1 ${fontNum} 0 R >> >> /Contents ${contentNum} 0 R >>`,
    })
    objects.push({
      n: contentNum,
      body: streamBody(`BT\n/F1 18 Tf\n72 720 Td\n(${text.replace(/([()\\])/g, '\\$1')}) Tj\nET`),
    })
  }

  objects.push({ n: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' })
  objects.push({
    n: 2,
    body: `<< /Type /Pages /Kids [${pageNums.map((num) => `${num} 0 R`).join(' ')}] /Count ${pageNums.length} >>`,
  })
  objects.push({ n: fontNum, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' })
  return buildClassicPdf(objects)
}

/* ------------------------------------------------------------------ *
 * 路由测试的最小 req / res（与 routes_test 同形）
 * ------------------------------------------------------------------ */

function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    writeHead(status, headers) {
      this.statusCode = status
      this.headers = headers ?? {}
    },
    setHeader(key, value) {
      this.headers[key.toLowerCase()] = value
    },
    end(chunk) {
      this.body = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk ?? ''), 'utf8')
    },
    json() {
      return JSON.parse(this.body.toString('utf8'))
    },
  }
}

async function call(handler, req) {
  const res = makeRes()
  await handler(req, res)
  return res
}

/** 前两个字节是不是 JPEG 的 SOI（FFD8）。 */
function isJpeg(bytes) {
  return bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8
}

/* ------------------------------------------------------------------ *
 * 用例
 * ------------------------------------------------------------------ */

export default async function run() {
  // ---- ① 两页都是整页图 → 扫描件 ----
  {
    const buf = buildScanPdf([{ image: 'dct' }, { image: 'flate' }])

    const extracted = extractPdfText(buf)
    assert.deepEqual(extracted.imageOnlyPages, [1, 2], '两页都该认成「只有图、没有文字层」')
    assert.equal(extracted.imagePages, 2)
    assert.equal(extracted.chars, 0, '扫描件不该有字')

    const book = parsePdf(buf, { filename: 'scan.pdf' })
    assert.equal(book.meta.sourceFormat, 'pdf')
    assert.equal(book.meta.pdfScan, true)
    assert.equal(book.meta.pdfScanPageCount, 2)
    assert.equal(book.meta.converterVersion, 'pdf/3-scan')
    assert.equal(book.meta.tocSource, 'auto')
    assert.equal(book.spine.length, Math.ceil(2 / 10), '每 10 页一章：2 页 = 1 章')
    assert.equal(book.toc.length, 1)
    assert.equal(book.toc[0].label, '第 1–2 页')

    // ---- ③ 章节 html：页图地址 + 正确页号 ----
    const html = await book.chapterHtml(book.spine[0].href)
    assert.match(html, /class="dsw-scan-page"/)
    assert.ok(html.includes(`/api/dsh-reading/pdfpage?book=${book.bookHash}`), 'html 里要带本书的 bookHash')
    assert.ok(html.includes('page=1"'), '第 1 页的地址要对')
    assert.ok(html.includes('page=2"'), '第 2 页的地址要对')
    // 页图章节必须是**一份完整 XHTML**：章节按 application/xhtml+xml 下发，
    // 裸片段（多个根元素 / 未转义的 &）会让浏览器当场报解析错误。
    assert.ok(html.trimStart().startsWith('<?xml'), '章节要带 XML 声明')
    assert.equal((html.match(/<html\b/g) ?? []).length, 1, '只能有一个根 html')
    assert.equal(html.includes('&amp;page='), true, '属性里的 & 要转义')
  }

  // ---- ② 图片页 + 文字页混到阈值以下 → 走老链 ----
  {
    const buf = buildScanPdf([
      { image: 'dct' },
      { text: 'First text page' },
      { text: 'Second text page' },
      { text: 'Third text page' },
    ])
    const extracted = extractPdfText(buf)
    assert.deepEqual(extracted.imageOnlyPages, [1], '只有第 1 页是图片页')
    assert.equal(extracted.imagePages, 1)
    assert.ok(extracted.chars > 0)

    const book = parsePdf(buf, { filename: 'mixed.pdf' })
    assert.equal(book.meta.pdfScan, undefined, '混排书不该打扫描件的旗')
    assert.equal(book.meta.pdfScanPageCount, undefined)
    assert.equal(book.meta.converterVersion, 'pdf/1', '老链的转换器版本不许变')
    const html = await book.chapterHtml(book.spine[0].href)
    assert.equal(html.includes('/api/dsh-reading/pdfpage'), false, '老链不该出现页图地址')
    assert.match(html, /First text page|Second text page|Third text page/)
  }

  // ---- 阈值：小图标不算整页图 ----
  {
    const buf = buildScanPdf([{ icon: true }, { text: 'Icon page text' }])
    const extracted = extractPdfText(buf)
    assert.equal(extracted.imagePages, 0, '72×74 的小图不该算整页图')
    assert.deepEqual(extracted.imageOnlyPages, [])
    const book = parsePdf(buf)
    assert.equal(book.meta.pdfScan, undefined)
  }

  // ---- 纯函数：scanChapters 自己也能单测 ----
  {
    const built = scanChapters({ bookHash: 'a'.repeat(64), pages: new Array(11).fill(null) })
    assert.equal(built.tocSource, 'auto')
    assert.equal(built.chapters.length, 2)
    assert.equal(built.chapters[0].label, '第 1–10 页')
    assert.equal(built.chapters[1].label, '第 11 页', '单页章只写一个页号')
    assert.match(built.chapters[0].html, /page=10/)
  }

  // ---- ④⑤ store.scanPage：字节 + 缓存 + 越界 ----
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-reading-pdfscan-'))
  const store = new LibraryStore({ libraryDir: dir, deviceId: 'mac-scan01', logger: { warn: () => {} } })
  try {
    // 4 张图 + 1 页尾字：图片页占 4/5 = 0.8，正好压在阈值上（≥0.8 才算扫描件）。
    const buf = buildScanPdf([{ image: 'dct' }, { image: 'flate' }, { image: 'dct' }, { image: 'dct' }, { text: 'Tail page' }])
    const { bookHash, meta } = await store.importBook({ filename: 'scan.pdf', dataBase64: buf.toString('base64') })
    assert.equal(meta.pdfScan, true)
    assert.equal(meta.sourceFormat, 'pdf')
    assert.equal(meta.pdfPages, 5)

    const first = await store.scanPage(bookHash, 1)
    assert.ok(first, '第 1 页要抽得出图')
    assert.equal(first.mediaType, 'image/jpeg')
    assert.equal(isJpeg(first.bytes), true, '直通的字节必须从 FFD8 开始')

    // [FlateDecode, DCTDecode]：先 inflate 再直通
    const sixth = await store.scanPage(bookHash, 2)
    assert.ok(sixth, '压缩过的页图也要抽得出')
    assert.equal(sixth.mediaType, 'image/jpeg')
    assert.equal(isJpeg(sixth.bytes), true)
    assert.deepEqual(sixth.bytes, JPEG_1PX, '解完压缩就是原始 JPEG 字节')

    // 第二次读走缓存（文件真的落在 pages/ 里）
    const cachedFile = path.join(store.paths.bookDir(bookHash), 'pages', 'p001.jpg')
    const onDisk = await fs.readFile(cachedFile)
    assert.deepEqual(onDisk, first.bytes, '页图要落在 pages/p001.jpg')
    const again = await store.scanPage(bookHash, 1)
    assert.deepEqual(again.bytes, first.bytes)

    // ⑤ 越界 / 文字页（没有整页图）→ null
    assert.equal(await store.scanPage(bookHash, 0), null)
    assert.equal(await store.scanPage(bookHash, 6), null)
    assert.equal(await store.scanPage(bookHash, 1.5), null)
    assert.equal(await store.scanPage(bookHash, 5), null, '有文字但没整页图的那页也该 null')

    // 老库的扫描件（早先版本导入：meta 里没有 pdfScan，转换器还是 pdf/1）：
    // 同一个文件再导一次，这几面旗要按本次解析结果校正回来。
    const metaFile = path.join(store.paths.bookDir(bookHash), 'meta.json')
    const stale = JSON.parse(await fs.readFile(metaFile, 'utf8'))
    delete stale.pdfScan
    delete stale.pdfScanPageCount
    stale.converterVersion = 'pdf/1'
    stale.tocSource = 'none'
    await fs.writeFile(metaFile, JSON.stringify(stale, null, 2))
    const reimported = await store.importBook({ filename: 'scan.pdf', dataBase64: buf.toString('base64') })
    assert.equal(reimported.meta.pdfScan, true, '再导一次要把扫描件这面旗补回来')
    assert.equal(reimported.meta.pdfScanPageCount, 5)
    assert.equal(reimported.meta.converterVersion, 'pdf/3-scan')
    assert.equal(reimported.meta.tocSource, 'auto')

    // ---- ⑥ 路由 ----
    const handler = createHandler({ store, logger: { warn: () => {} } })
    const ok = await call(handler, {
      method: 'GET',
      url: `${API_PREFIX}/pdfpage?book=${meta.bookHash}&page=1`,
    })
    assert.equal(ok.statusCode, 200)
    assert.equal(ok.headers['content-type'], 'image/jpeg')
    assert.equal(ok.headers['cache-control'], 'private, max-age=31536000')
    assert.equal(ok.headers['x-content-type-options'], 'nosniff')
    assert.equal(isJpeg(ok.body), true)

    const missing = await call(handler, {
      method: 'GET',
      url: `${API_PREFIX}/pdfpage?book=${meta.bookHash}&page=99`,
    })
    assert.equal(missing.statusCode, 404)
    const payload = missing.json()
    assert.equal(payload.ok, false)
    assert.equal(payload.error.code, 'E_PDF_PAGE_NOT_FOUND')
    assert.match(payload.error.message, /[\u4e00-\u9fa5]/, '文案要是中文')
    assert.equal(payload.error.message.includes('page='), false, '不许把内部字段名回显给用户')

    const noPage = await call(handler, {
      method: 'GET',
      url: `${API_PREFIX}/pdfpage?book=${meta.bookHash}`,
    })
    assert.equal(noPage.statusCode, 404, '没给页号也是「这一页读不出来」')
    assert.equal(noPage.json().error.code, 'E_PDF_PAGE_NOT_FOUND')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }

  // ---- 页图对象本身：最大的一张胜出 ----
  {
    const buf = buildScanPdf([{ image: 'dct' }])
    const doc = new PdfDocument(buf)
    doc.load()
    const pages = doc.pages()
    const image = pageImageObject(doc, pages[0])
    assert.ok(image, '页里要能找到位图对象')
    assert.equal(image.width, 1200)
    assert.equal(image.height, 1785)
    assert.equal(image.area, 1200 * 1785)
    const decoded = decodeImageBytes(doc, image.obj)
    assert.equal(decoded.mediaType, 'image/jpeg')
    assert.deepEqual(decoded.bytes, JPEG_1PX)
  }

  console.log('pdf_scan: 6 组用例通过')
}