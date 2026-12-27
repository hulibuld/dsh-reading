#!/usr/bin/env node
/**
 * 0.14.0 改进回归测试（纯函数 + 轻量路由桩，不联网）：
 *
 *   1. 原生 Intl.Segmenter 中文分词：profile.js 与 threads.js 消除跨词残渣，
 *      同时保留 2–4 字完整词组与合成双字词；
 *   2. 问 AI 自动注入全书蒸馏背景：buildAskPrompt 缺省逐字节不变，传入 bookContext
 *      时带入全书主线与本章主旨并限长 ≤400 字；
 *   3. 00 全书地图 Mermaid mindmap 目录结构图：目录 <2 条不生成（不破坏旧块契约），
 *      目录 ≥2 条生成 map-tree 块、清洗特殊符号、上限 40 节点；
 *   4. 人物关系非虚构误判的手动 force:true 覆盖入口（前端源码接线校验）。
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { focusTerms } from '../lib/profile.js'
import { gramTerms } from '../lib/threads.js'
import { buildAskPrompt } from '../lib/ask.js'
import { bookContextOf } from '../lib/routes.js'
import { MAP_BLOCK_ID, MAP_TREE_BLOCK_ID, buildMapTree, planSync } from '../lib/notesync.js'

export default async function run() {
  let passed = 0
  const cases = {
    'profile.focusTerms 用 Intl.Segmenter 消除跨词残渣'() {
      const qs = [
        '主题阅读的方法到底怎么用？',
        '主题阅读的方法在专业书里适用吗？',
        '检视阅读和主题阅读有什么区别？',
        '检视阅读一般花多长时间？',
      ]
      const focus = focusTerms(qs)
      assert.ok(focus.includes('主题阅读'), `应包含主题阅读，实际：${focus.join(',')}`)
      assert.ok(focus.includes('检视阅读'), `应包含检视阅读，实际：${focus.join(',')}`)
      assert.equal(focus.includes('题阅读'), false, `不应出现跨词残渣「题阅读」：${focus.join(',')}`)
      assert.equal(focus.includes('视阅读'), false, `不应出现跨词残渣「视阅读」：${focus.join(',')}`)
    },

    'threads.gramTerms 保持词边界不产生跨词残渣'() {
      const terms = gramTerms('主题阅读的方法与沉默的螺旋')
      assert.ok(terms.includes('主题阅读'), `应抽出「主题阅读」：${terms.join(',')}`)
      assert.ok(terms.includes('螺旋'), `应抽出「螺旋」：${terms.join(',')}`)
      assert.equal(terms.includes('题阅读'), false, `不应抽出跨词残渣「题阅读」：${terms.join(',')}`)
      assert.equal(terms.includes('默的螺'), false, `不应抽出跨词残渣「默的螺」：${terms.join(',')}`)
    },

    'buildAskPrompt 缺省 bookContext 与不传逐字节一致'() {
      const base = {
        bookTitle: '如何阅读一本书',
        author: '莫提默·艾德勒',
        chapterLabel: '第一章 阅读的活力与艺术',
        selectedText: '阅读是一种主动的活动。',
        surroundingText: '阅读是一种主动的活动。读者越主动，收获越多。',
        question: '这里的主动具体指什么？',
      }
      assert.equal(buildAskPrompt(base), buildAskPrompt({ ...base, bookContext: '' }))
      assert.equal(buildAskPrompt(base).includes('全书背景'), false)
    },

    'buildAskPrompt 传入 bookContext 时注入并限长 400 字'() {
      const longContext = '全书主线：' + '论'.repeat(500)
      const prompt = buildAskPrompt({
        bookTitle: '如何阅读一本书',
        selectedText: '阅读是一种主动的活动。',
        question: '为什么？',
        bookContext: longContext,
      })
      assert.ok(prompt.includes('全书背景（供参考，优先以当前原文为准）：'))
      const line = prompt.split('\n').find((item) => item.startsWith('全书背景'))
      assert.ok(line && line.length <= 430, `全书背景行过长：${line?.length}`)
    },

    'bookContextOf 从 distill.json 提取全书主线与本章主旨'() {
      assert.equal(bookContextOf(null, 'ch1.xhtml'), '')
      const distill = {
        skeleton: { oneLine: '把阅读分成四个层次的实操手册', thesis: '阅读是主动追问的过程' },
        chapters: [
          { href: 'ch1.xhtml', status: 'done', thesis: '主动阅读决定理解深度' },
          { href: 'ch2.xhtml', status: 'failed', thesis: '不应出现' },
        ],
      }
      const ctx1 = bookContextOf(distill, 'ch1.xhtml')
      assert.ok(ctx1.includes('全书主线：把阅读分成四个层次的实操手册'))
      assert.ok(ctx1.includes('本章主旨：主动阅读决定理解深度'))
      const ctx2 = bookContextOf(distill, 'ch2.xhtml')
      assert.ok(ctx2.includes('全书主线：把阅读分成四个层次的实操手册'))
      assert.equal(ctx2.includes('不应出现'), false)
    },

    'buildMapTree 目录少于 2 条返回空串，≥2 条输出 Mermaid mindmap'() {
      assert.equal(buildMapTree([], '测试书'), '')
      assert.equal(buildMapTree([{ label: '唯一一章', spineIndex: 0 }], '测试书'), '')

      const tree = buildMapTree([
        {
          label: '第一章 (起步)[导论]',
          spineIndex: 0,
          children: [{ label: '1.1 什么是阅读', spineIndex: 0 }],
        },
        { label: '第二章 检视阅读', spineIndex: 1 },
      ], '如何阅读一本书')
      assert.ok(tree.includes('```mermaid\nmindmap'))
      assert.ok(tree.includes('root((《如何阅读一本书》))'))
      assert.ok(tree.includes('    第一章 起步 导论'))
      assert.ok(tree.includes('      1.1 什么是阅读'))
      assert.ok(tree.includes('    第二章 检视阅读'))
    },

    'buildMapTree 超过 40 个节点自动截断并给出提示'() {
      const many = Array.from({ length: 50 }, (_, i) => ({ label: `第 ${i + 1} 章`, spineIndex: i }))
      const tree = buildMapTree(many, '长篇大论')
      assert.ok(tree.includes('第 40 章'))
      assert.equal(tree.includes('第 41 章'), false)
      assert.ok(tree.includes('目录共 50 条，结构图仅展示前 40 条'))
    },

    'planSync 在目录 ≥2 条时为 00 全书地图追加 map-tree 块'() {
      const meta = {
        bookHash: 'abcdef0123456789',
        title: '测试书',
        spine: [{ href: 'c1.xhtml', index: 0 }, { href: 'c2.xhtml', index: 1 }],
      }
      const noToc = planSync({ meta, toc: { toc: [], source: 'none' }, distill: null, annotations: [], qa: [] })
      assert.deepEqual(noToc.files[0].blocks.map((b) => b.id), [MAP_BLOCK_ID])

      const withToc = planSync({
        meta,
        toc: { toc: [{ label: '第一章', spineIndex: 0 }, { label: '第二章', spineIndex: 1 }], source: 'nav' },
        distill: null,
        annotations: [],
        qa: [],
      })
      assert.deepEqual(withToc.files[0].blocks.map((b) => b.id), [MAP_BLOCK_ID, MAP_TREE_BLOCK_ID])
    },

    '客户端人物关系卡片提供非虚构误判手动 force 覆盖入口'() {
      const notesSrc = readFileSync(new URL('../client/src/notes.js', import.meta.url), 'utf8')
      const appSrc = readFileSync(new URL('../client/src/app.js', import.meta.url), 'utf8')
      assert.ok(notesSrc.includes("onBuild({ force: true })"), 'RelationsCard 应提供 force:true 按钮')
      assert.ok(notesSrc.includes('仍按小说抽一批'), 'RelationsCard 应有明确中文按钮文案')
      assert.ok(appSrc.includes('relationsBuild(bookHash, opts)'), 'app.js 应将 options 透传给 relationsBuild')
    },
  }

  for (const [name, fn] of Object.entries(cases)) {
    try {
      await fn()
      passed += 1
      console.log('  ✓ ' + name)
    } catch (error) {
      console.error('  ✗ ' + name)
      throw error
    }
  }
  console.log('v014: ' + passed + ' 项通过')
}
