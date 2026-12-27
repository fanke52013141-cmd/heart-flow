// Local, read-only. Never follows file names or URLs from the manifest or job list.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const hash = text => createHash('sha256').update(text).digest('hex')
const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))

function load(dir) {
  const manifest = read(join(dir, 'handoff.json'))
  const body = readFileSync(join(dir, 'article.md'), 'utf8')
  const lines = body.split('\n')
  if (manifest.schema !== 1 || manifest.body !== 'article.md' || !manifest.articleId || !manifest.versionId ||
      manifest.publishAuthorized !== false || manifest.bodySha256 !== hash(body) ||
      !Array.isArray(manifest.sections) || !manifest.sections.length) throw Error('母稿不完整或正文已在包外改动，请从心流重新导出')
  const map = new Map()
  let start = 1
  for (const item of manifest.sections) {
    if (!item.id || map.has(item.id) || item.startLine !== start || !Number.isInteger(item.endLine) ||
        item.endLine < start || item.endLine > lines.length ||
        hash(lines.slice(start - 1, item.endLine).join('\n').trim()) !== item.sha256) throw Error('章节索引与正文不一致')
    map.set(item.id, item.sha256)
    start = item.endLine + 1
  }
  if (start !== lines.length + 1) throw Error('章节索引不完整')
  return { manifest, map }
}

export function compareHandoffs(before, after, file) {
  const a = load(before)
  const b = load(after)
  if (a.manifest.articleId !== b.manifest.articleId) throw Error('请选择同一篇文章的两个版本')
  const tasks = read(file)
  if (!Array.isArray(tasks)) throw Error('任务清单应为 JSON 数组')
  const removed = [...a.map.keys()].filter(id => !b.map.has(id))
  const added = [...b.map.keys()].filter(id => !a.map.has(id))
  const changed = [...a.map.keys()].filter(id => b.map.has(id) && b.map.get(id) !== a.map.get(id))
  const touched = new Set([...removed, ...changed])
  const draft = b.manifest.status !== 'approved' || b.manifest.pending?.length !== 0
  const results = tasks.map(task => {
    const ids = task.sectionIds
    const unknown = task.articleId !== a.manifest.articleId || task.versionId !== a.manifest.versionId ||
      !Array.isArray(ids) || ids.length === 0 || ids.some(id => !a.map.has(id))
    const affected = unknown ? [] : ids.filter(id => touched.has(id))
    const reordered = !unknown && [...a.map.keys()].filter(id => ids.includes(id) && b.map.has(id)).join(',') !==
      [...b.map.keys()].filter(id => ids.includes(id) && a.map.has(id)).join(',')
    const check = unknown ? '映射缺失或版本不符，人工确认' : draft ? '新版仅供审阅'
      : affected.length ? '引用章节已改动或删除' : reordered ? '引用章节顺序变化'
      : task.wholeArticle && added.length ? '全文任务需检查新增章节' : '引用章节未变'
    return { id: task.id, channel: task.channel, format: task.format, affected, check, needsReview: check !== '引用章节未变' }
  })
  return { articleId: b.manifest.articleId, versionId: b.manifest.versionId, publishAuthorized: false,
    draft, added, changed, removed, tasks: results }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 5) throw Error('用法 node compare-handoffs.mjs 旧包目录 新包目录 tasks.json')
    console.log(JSON.stringify(compareHandoffs(...process.argv.slice(2)), null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
