# 扫描版 PDF：按页读图

> 2026-11-28 用户报「《用美国小孩的方法学英文》这本 PDF 打开全是乱码」。这份文档是诊断结论 + 修法契约，写代码的人按 §4 照做，不要自己另立方案。

## 1. 现象与实测数据

书库里的副本 `~/.dsh-reading/dsh-reading/books/c527ff4d8dd4853f/book.pdf`（39.6 MB / 306 页），
用插件解析链直接跑：

```
node .qa/pdf-probe.mjs <book.pdf>
→ pages: 306  chars: 768  unmapped: 0  failed: 0
→ 有文字的页：1 / 306（第 6 页）
→ 第 6 页文本："-·· \nMorning \n\n• \n- -\n\"\"\"\"...��)(/9�1Be'Sl��/J ..."
```

逐页看内容流：

| 页 | 内容流 | 字体 |
|---|---|---|
| 1、2、5、7、30、100、200、306 | 33 字节，只有 `q / 1188 0 0 1779 0 0 cm /Im0 Do /Q` | 无 |
| 6 | 10051 字节，1 个 BT、138 个 Tj、16 个 `Do` | 28 个 Type0/Identity-H 子集字体，**都有 ToUnicode** |

结论三条：

1. **这本书本身是扫描版**：305 页里只有一张整页位图，没有文字层。整页图是
   `1188×1779 / 1200×1785 / 1212×1785`、`DeviceRGB`、`DCTDecode`（即 JPEG 原字节，212 KB 左右一张）。
2. **第 6 页混进了一层坏文字**：它有一层真实文字（Times New Roman / Calibri 等子集 + ToUnicode），
   但内容明显是「图形字 + 别的语种 OCR 残留」拼出来的，抽出来就是乱码。
3. **闸门被这一页骗过去了**：`extractPdfText` 的判定是 `chars === 0` 或 `usablePages === 0` 才抛
   `E_PDF_NO_TEXT`。这里 `chars = 768`、第 6 页有段落，两道闸都过 → 书被当成正常 PDF 导入，
   于是用户在阅读器里看到的是「一本几乎空白、只有一页鬼画符」的书。

## 2. 根因

- 文件是扫描件（根因，改不了）；
- 插件没有「扫描件」这条支路，只能拿文字层当全部内容；
- 单页坏文字层把「读不到字」的判定骗成了「读到了字」，让用户看不到任何有用的提示。

## 3. 不做什么

- **不做 PDF 光栅化渲染器**（`docs/22` 二期）：仍守着「零运行时依赖」。
- **不做 OCR 内建**：OCR 在插件外做（本机已用 macOS Vision 跑完，结果见 `.qa/ocr-all.jsonl`），
  插件只负责把页图按页给出去。
- **不猜乱码**：抽出来的字不可信就整页当图，绝不把乱码当正文塞给读者。

## 4. 修法契约（实现照此）

### 4.1 页图抽取（`lib/pdf.js`）

新增两个导出，放在 `PdfDocument` 之后：

```js
/** 页面里面积最大的位图对象；没有就 null。 */
export function pageImageObject(doc, page) → { obj, width, height, area } | null

/** 位图对象 → 可下发的图片字节。 */
export function decodeImageBytes(doc, obj) → { bytes: Buffer, mediaType: string } | null
```

- `pageImageObject`：读 `page.resources` 的 `/XObject`，筛 `Subtype = Image`、`Width*Height ≥ 200000`
  （跳过图标），取面积最大的一张。
- `decodeImageBytes`：
  - `DCTDecode` → `{ bytes: rawStreamBytes, mediaType: 'image/jpeg' }`（原字节直通，不解码）；
  - `[FlateDecode, DCTDecode]` → 先 `inflate` 再直通（第 6 页的 `Im0` 是这种）；
  - `JPXDecode` → `image/jp2`（浏览器支持有限，先直通，失败就 null）；
  - 裸像素（无 DCT/JPX）→ **返回 null**，记 TODO 指向 `docs/22` 的 PNG 编码器。
- 不改动 `extractPageText` 的乱码判定逻辑，只加统计。

### 4.2 扫描件判定（`lib/pdf.js` 的 `extractPdfText` / `parsePdf`）

`extractPdfText` 返回值**新增**两个字段（老字段全部保持不变）：

```js
{ info, pages, chars, unmapped, failedPages,
  imageOnlyPages: number[],   // 内容流里没有 BT/Tj/TJ、但有大图的页号（1 起）
  imagePages: number }        // 有大图的页数
```

判定（写在 `parsePdf` 里，纯函数便于单测）：

```js
const scanMode = extracted.pages.length > 0
  && extracted.imageOnlyPages.length / extracted.pages.length >= 0.8
  && extracted.chars / extracted.pages.length < 20
```

`scanMode = true` 时**不再走** `chaptersFromPages` / `parsePaper`，改走新函数
`scanChapters({ bookHash, pages, perChapter = 10 })`：

- 每 10 页一章，label 形如 `第 1–10 页`（单页章为 `第 306 页`）；
- 每章 `html` 直通（`buildReflowedBook` 已支持 `chapter.html`）：

```html
<section class="dsw-scan-page"><img src="/api/dsh-reading/pdfpage?book=<bookHash>&amp;page=<n>" alt="第 <n> 页" /></section>
```

- 注意 `&amp;`：章节按 `application/xhtml+xml` 下发，裸 `&` 是 XML 致命错误（实测整章白屏）。
- `bookHash = sha256(buf)` 前 64 位 hex，与 `buildReflowedBook` 内部算的是同一个值：**先在
  `parsePdf` 里算出来**再拼 html，不要靠字符串替换。
- meta 增加：`pdfScan: true`、`pdfScanPageCount: <页数>`；`converterVersion = 'pdf/3-scan'`；
  `tocSource = 'auto'`（目录就是章列表）。
- `scanMode = false` 时行为一字不改。

`E_PDF_NO_TEXT` 的触发条件调整为：`chars === 0 && !scanMode`，或 `scanMode && 页图一张都取不到`
（文案改成分两种：「这本 PDF 是扫描件，而且页图抽不出来」/ 原来的「读不到文字」）。

### 4.3 页图缓存与读取（`lib/store.js`）

```js
/** 扫描版某一页的图；没有就 null。@returns {Promise<{bytes: Buffer, mediaType: string}|null>} */
async scanPage(bookHash, page)
```

- 缓存路径 `<bookDir>/pages/p<page 三位零填充>.jpg`（例如 `pages/p007.jpg`），书目录内，走 `paths` 守卫；
- 未命中时：读 `<bookDir>/book.pdf`（`meta.sourceFormat === 'pdf'`），`parsePdf` 级别的
  `PdfDocument` 打开 → `pageImageObject` → `decodeImageBytes` → `writeFileAtomic` 落盘；
- `page` 必须是 1..`meta.pdfPages` 的整数，越界直接 `null`（路由给 404）；
- 采样缩放不在这里做（页面图原样给，前端 CSS 缩放）。

### 4.4 路由（`lib/routes.js`）

`GET /api/dsh-reading/pdfpage?book=<hash>&page=<n>`：

- 头：`content-type: <mediaType>`、`cache-control: private, max-age=31536000`（书不会变）、
  `x-content-type-options: nosniff`、`content-length`；
- 越界 / 抽不到 → `E_PDF_PAGE_NOT_FOUND`（404，文案「这一页读不出来。」，detail 带页号）；
- 客户端 `client/src/api.js` 加一个 `pdfPageUrl(bookHash, page)` 的纯函数（只拼 URL，不发请求），
  reader 与 shelf 都能用。

### 4.5 客户端

- `client/src/reader.js` 的 `frameCss()`：加 `.dsw-scan-page { display:block; margin:0 auto 8px; }`
  与 `.dsw-scan-page img { display:block; width:100%; height:auto; }`；
- `client/src/shelf.js`：书卡读 `meta.pdfScan === true` 时给一个角标「扫描版」，样式走
  `--dsh-reading-*` token（`client/src/style.js` 末尾追加 `CSS_SCAN`，再拼进导出串）；
- 章节 iframe 的 CSP 已允许 `img-src 'self'`，绝对路径 `/api/dsh-reading/pdfpage` 同源，无需改 CSP。

### 4.6 测试

新增 `test/pdf_scan_test.mjs` 并登记进 `test/run.mjs`（按现有 45 套的写法）：

- 用**合成 PDF**（手写最小 PDF 字节：`/XObject /Im0` + 一段 base64 的小 JPEG，加一页纯文字页），
  不依赖真实书、不联网；
- 断言：① 2/2 图片页 → `meta.pdfScan === true`，章节数 = ceil(2/10)；② 图片页 + 文字页混合到
  阈值以下 → `pdfScan` 不出现，走老链；③ 章节 html 里含 `/api/dsh-reading/pdfpage?book=` 与正确页号；
  ④ `scanPage` 返回的字节以 `FFD8` 开头、mediaType 为 `image/jpeg`；⑤ 越界页返回 null；
  ⑥ 路由 404 的 code 是 `E_PDF_PAGE_NOT_FOUND`。

## 5. 验收

```bash
cd /Users/joyfon620/Documents/deepseek/default-workspace/dsh-Reading
node test/run.mjs            # 45 套 + 新增 1 套全绿
node golden/run.mjs          # PASS 318/318
node client/build.mjs --check
node .qa/pdf-scan-check.mjs ~/.dsh-reading/dsh-reading/books/c527ff4d8dd4853f/book.pdf
#   期望：scanMode=true / 306 页 / 章节 31 / 抽取第 1、6、300 页各一张 JPEG（FFD8 开头）
```

## 6. 本地已备好的中间产物

| 路径 | 内容 |
|---|---|
| `.qa/pages/pNNN.jpg` | 已导出的 306 页整页图（37 MB），供 OCR 与人工比对；**不进 git** |
| `.qa/ocr-all.jsonl` | macOS Vision OCR 的逐页结果（`{page, lines:[{t,x,y,h}]}`），供后续文字层/搜索用 |
| `.qa/export-pages.mjs` | 导出脚本（`node .qa/export-pages.mjs <pdf> <outDir>`） |
| `.qa/pdf-struct.mjs` | 逐页字体/内容流诊断（`node .qa/pdf-struct.mjs <pdf> 1 6 100`） |
| `.qa/ocr-run.swift` + `.qa/ocr-run` | Vision OCR 批处理（`./.qa/ocr-run .qa/pages out.jsonl`） |