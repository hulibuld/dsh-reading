#!/usr/bin/env node
/**
 * 扫描版按页读图 —— 真实书验收（docs/28 §5）。
 *
 *   node .qa/pdf-scan-check.mjs ~/.dsh-reading/dsh-reading/books/<hash>/book.pdf
 *
 * 期望（这本《用美国小孩的方法学英文》）：
 *   scanMode=true / 306 页 / 章节 31 / 第 1、6、300 页各一张 FFD8 开头的 JPEG。
 *
 * 只读：不写书库、不改文件，只把页图算出来看看字节头对不对。
 */

import { readFileSync } from 'node:fs'
import {
  PdfDocument,
  parsePdf,
  pageImageObject,
  decodeImageBytes,
} from '../lib/pdf.js'

const pdfPath = process.argv[2]
if (!pdfPath) {
  console.error('用法：node .qa/pdf-scan-check.mjs <book.pdf>')
  process.exit(2)
}

const problems = []
const buf = readFileSync(pdfPath)
const book = parsePdf(buf, { filename: 'book.pdf' })

const pages = book.meta.pdfPages
const chapters = book.spine.length
const scanMode = book.meta.pdfScan === true

console.log(`scanMode=${scanMode} pages=${pages} chapters=${chapters}`)
console.log(`converterVersion=${book.meta.converterVersion} tocSource=${book.meta.tocSource} toc=${book.toc.length}`)

if (!scanMode) problems.push('meta.pdfScan 不是 true —— 这本书仍被当成文字版 PDF')
if (book.meta.pdfScanPageCount !== pages) problems.push(`meta.pdfScanPageCount=${book.meta.pdfScanPageCount} 与 pdfPages=${pages} 不一致`)
if (chapters !== Math.ceil(pages / 10)) problems.push(`章节数 ${chapters} ≠ ceil(${pages}/10)=${Math.ceil(pages / 10)}`)
if (book.toc.length !== chapters) problems.push(`目录 ${book.toc.length} 条 ≠ 章节数 ${chapters}`)

// 章节 html 里要有页图地址，且第一章从第 1 页开始。
const firstHtml = await book.chapterHtml(book.spine[0].href)
if (!firstHtml.includes(`/api/dsh-reading/pdfpage?book=${book.bookHash}`)) {
  problems.push('第一章 html 里没有页图地址')
}
if (!/page=1"/.test(firstHtml)) problems.push('第一章 html 里没有第 1 页的地址')
const lastHtml = await book.chapterHtml(book.spine[chapters - 1].href)
if (!lastHtml.includes(`page=${pages}"`)) problems.push(`最后一章 html 里没有第 ${pages} 页的地址`)

// 抽页图：文档结构与 store 走的是同一套函数。
const doc = new PdfDocument(buf)
doc.load()
const pageList = doc.pages()

for (const pageNo of [1, 6, 300]) {
  if (pageNo > pages) {
    problems.push(`这本书只有 ${pages} 页，抽不了第 ${pageNo} 页`)
    continue
  }
  const image = pageImageObject(doc, pageList[pageNo - 1])
  const decoded = image ? decodeImageBytes(doc, image.obj) : null
  const ok = decoded && decoded.bytes.length > 1024 &&
    decoded.bytes[0] === 0xff && decoded.bytes[1] === 0xd8
  const size = image ? `${image.width}x${image.height}` : 'no image'
  console.log(
    `p${pageNo}: ${size} ${decoded ? decoded.mediaType : 'none'} ` +
      `${decoded ? decoded.bytes.length + 'B' : '-'} ${ok ? 'ffd8 ok' : 'NOT JPEG'}`,
  )
  if (!ok) problems.push(`第 ${pageNo} 页抽不出 FFD8 开头的 JPEG（${size}）`)
}

if (problems.length > 0) {
  console.error('')
  for (const problem of problems) console.error(`FAIL ${problem}`)
  process.exit(1)
}
console.log('')
console.log(`PASS 扫描件按页读图：${pages} 页 / ${chapters} 章 / 第 1、6、300 页均直通 JPEG`)