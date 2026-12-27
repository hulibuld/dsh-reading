#!/usr/bin/env node
/**
 * 兼容性声明的守卫（0.13.4）。
 *
 * 起因：DSH 升到 0.3.0-rc.1 之后本插件整块消失。用户只看到「插件没了」，
 * 真实原因藏在 package.json 的一行：`engines.dsh` 写的是
 * `>=0.2.0-rc.1 <0.3.0-0` —— 上界把 0.3.0 整个排除掉了。
 *
 * 这类错误的形状很讨厌：它不是运行时崩溃。宿主在加载阶段就把插件拒了，
 * 我们自己的代码一行都不会执行，所以业务测试永远抓不到它。
 * 只能在本地对 package.json 做静态检查。
 *
 * 判据必须是**真的算一遍范围**，不能拿子串凑：
 * `<0.4.0-0` 明明覆盖 0.3.x，字符串里却没有 "0.3" 三个字。
 * 写成子串判断，这条检查会误报，然后被迫加白名单，检查就废了。
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const PKG = new URL('../package.json', import.meta.url)
const pkg = JSON.parse(readFileSync(PKG, 'utf8'))

/** 把 "0.3.0-rc.1" 拆成 [0,3,0] + 预发布段。 */
function parseVersion(text) {
  const raw = String(text ?? '').trim().replace(/^v/, '')
  const [core, pre = ''] = raw.split('-', 2)
  const nums = core.split('.').map((part) => Number(part) || 0)
  while (nums.length < 3) nums.push(0)
  return { nums, pre: pre === '' ? null : pre.split('.') }
}

/** 预发布段的比较：数字按数值、字母按字典序，逐段比。 */
function comparePre(a, b) {
  if (a === null && b === null) return 0
  // 有预发布段的版本**小于**同号正式版（0.3.0-rc.1 < 0.3.0）
  if (a === null) return 1
  if (b === null) return -1
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i += 1) {
    const left = a[i]
    const right = b[i]
    if (left === undefined) return -1
    if (right === undefined) return 1
    const leftNum = /^\d+$/.test(left)
    const rightNum = /^\d+$/.test(right)
    if (leftNum && rightNum) {
      const diff = Number(left) - Number(right)
      if (diff !== 0) return diff < 0 ? -1 : 1
      continue
    }
    if (leftNum !== rightNum) return leftNum ? -1 : 1
    if (left !== right) return left < right ? -1 : 1
  }
  return 0
}

/** 两个版本谁大。 */
function compareVersion(leftText, rightText) {
  const left = parseVersion(leftText)
  const right = parseVersion(rightText)
  for (let i = 0; i < 3; i += 1) {
    if (left.nums[i] !== right.nums[i]) return left.nums[i] < right.nums[i] ? -1 : 1
  }
  return comparePre(left.pre, right.pre)
}

/** 一条比较符（>=x / <y / >z / <=w / =v）是否被 version 满足。 */
function satisfiesComparator(version, comparator) {
  const match = /^(>=|<=|>|<|=)?\s*(.+)$/.exec(comparator.trim())
  if (!match) return true
  const op = match[1] ?? '='
  const diff = compareVersion(version, match[2].trim())
  if (op === '>=') return diff >= 0
  if (op === '>') return diff > 0
  if (op === '<=') return diff <= 0
  if (op === '<') return diff < 0
  return diff === 0
}

/** 一个 range（`A B || C D`）是否被 version 满足。 */
function satisfies(version, range) {
  const text = String(range ?? '').trim()
  if (text === '') return false
  // `dsh.compatibility.dshReleases` 的键用「X+」表示「X 及以上」，
  // 那是宿主自己的写法，不是 semver 范围。先翻译成 >=X 再走同一条路。
  const normalized = text.endsWith('+') && !text.includes(' ') && !text.includes('||')
    ? '>=' + text.slice(0, -1).trim()
    : text
  return normalized.split('||').some((branch) => {
    const parts = branch.trim().split(/\s+/).filter((part) => part !== '')
    if (parts.length === 0) return false
    return parts.every((part) => satisfiesComparator(version, part))
  })
}

export default async function run() {
  let passed = 0
  const cases = {
    '范围判定本身是对的（正例）'() {
      assert.equal(satisfies('0.3.0-rc.1', '>=0.2.0-rc.1 <0.4.0-0'), true, '0.3.0-rc.1 应被这条范围接受')
      assert.equal(satisfies('0.2.2-rc.1', '>=0.2.0-rc.1 <0.4.0-0'), true)
      assert.equal(satisfies('0.4.0-rc.1', '>=0.2.0-rc.1 <0.4.0-0'), false, '0.4 超上界')
      assert.equal(satisfies('0.3.0', '>=0.2.0-rc.1 <0.3.0-0'), false, '正式 0.3.0 超 <0.3.0-0')
    },

    '预发布版本的先后顺序是对的'() {
      assert.equal(compareVersion('0.3.0-rc.1', '0.3.0'), -1, 'rc 小于正式版')
      assert.equal(compareVersion('0.3.0-rc.1', '0.3.0-rc.2'), -1)
      assert.equal(compareVersion('0.3.0-rc.10', '0.3.0-rc.9'), 1, 'rc.10 要大于 rc.9，不能按字符串比')
      assert.equal(compareVersion('0.2.9', '0.3.0-rc.1'), -1)
    },

    'engines.dsh 不是空串'() {
      const range = pkg.engines && pkg.engines.dsh
      assert.equal(typeof range, 'string', 'engines.dsh 必须是字符串')
      assert.notEqual(range.trim(), '', 'engines.dsh 不能空')
    },

    'engines.dsh 接受当前会遇到的 0.3 系列'() {
      const range = pkg.engines.dsh
      for (const version of ['0.3.0-rc.1', '0.3.0', '0.3.1']) {
        assert.equal(
          satisfies(version, range),
          true,
          `engines.dsh 拒绝了 ${version}（实际：${range}）。宿主会直接拒载本插件。`,
        )
      }
    },

    'engines.dsh 仍然接受 0.2 系列'() {
      const range = pkg.engines.dsh
      assert.equal(satisfies('0.2.0-rc.1', range), true, `丢了对 0.2 的支持（实际：${range}）`)
      assert.equal(satisfies('0.2.2-rc.3', range), true)
    },

    'engines.dsh 上界不是当前大版本（这次事故的形状）'() {
      const range = pkg.engines.dsh
      assert.equal(
        satisfies('0.3.0-rc.1', range),
        true,
        '上界把 0.3 排除了 —— 这正是 2026-12-13 插件整块消失的原因',
      )
    },

    'dsh.compatibility 与 engines.dsh 一致'() {
      const releases = pkg.dsh && pkg.dsh.compatibility && pkg.dsh.compatibility.dshReleases
      assert.ok(releases && typeof releases === 'object', '缺 dsh.compatibility.dshReleases')
      const keys = Object.keys(releases)
      assert.ok(keys.length > 0, 'dshReleases 不能空')
      assert.ok(
        keys.some((key) => satisfies('0.3.0-rc.1', key)),
        `dshReleases 没有一条覆盖 0.3.0-rc.1（实际：${keys.join(',')}）`,
      )
    },

    'client.inject 声明了界面用到的 slots 包'() {
      const client = pkg.dsh && pkg.dsh.client
      assert.ok(client && Array.isArray(client.inject), '缺 dsh.client.inject')
      assert.ok(
        client.inject.includes('@deepseek-ai/dsh-client-ui-slots'),
        '界面半用 slots.inject 注册面板，必须声明 @deepseek-ai/dsh-client-ui-slots',
      )
    },

    '版本号是合法 semver'() {
      assert.match(pkg.version, /^\d+\.\d+\.\d+$/, `version 不合法：${pkg.version}`)
    },
  }

  for (const [name, fn] of Object.entries(cases)) {
    try {
      fn()
      passed += 1
      console.log('  ✓ ' + name)
    } catch (error) {
      console.error('  ✗ ' + name)
      throw error
    }
  }
  console.log('compat: ' + passed + ' 项通过')
}
