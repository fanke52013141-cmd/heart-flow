import { createHash } from 'node:crypto'
import { mkdir, writeFile, rm, rename, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import MarkdownIt from 'markdown-it'
import type { Article } from '../../shared/contracts.js'
import { extractFactCandidates, FACT_LIMIT } from '../../shared/fact-candidates.js'
import { keepLines } from './editorial-context-builder.js'
import type { AppDatabase } from '../database.js'

const fingerprint = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')
const parser = new MarkdownIt()

function textOnly(raw: string) {
  if (/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\n---(?:\s|$)/.test(raw))
    throw new Error('正文包含文档元数据，请检查后重新导出母稿')
  const body = raw.replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]\n]*\]\([^\n)]*\)/g, '〔配图未附〕')
    .replace(/<img\b[^>]*>/gi, '〔配图未附〕')
    .replace(/\[([^\]\n]+)\]\((?:file:|moliu-asset:|[a-z]:[\\/]|\/)[^)\n]*\)/gi, '$1')
  if (/<!--|!\[|(?:file|moliu-asset|data):(?:\/|image|application)|\b[a-z]:[\\/]|\\\\[^\\\n]+\\|(?:^|[\s(>"'（：])\/(?:[^/\s]+\/)+|(?:^|[\s(>"'（：])\/(?:Users|home|private|var|tmp|mnt|Volumes|opt|root|etc)\/|<\s*(?:script|iframe|object|embed|style|meta|input)\b/im.test(body))
    throw new Error('正文中仍有本地路径、附件或隐藏标记，请检查后重新导出母稿')
  return body
}

export function sectionIndex(body: string) {
  const lines = body.split('\n')
  const starts: { line: number; heading: string }[] = []
  const tokens = parser.parse(body, {})
  for (const [index, token] of tokens.entries()) {
    if (token.level === 0 && token.type === 'heading_open' && token.map)
      starts.push({ line: token.map[0], heading: tokens[index + 1]?.content ?? '' })
  }
  if (starts[0]?.line !== 0) starts.unshift({ line: 0, heading: '' })
  const used = new Map<string, number>()
  return starts.map(({ line, heading }, i) => {
    const seq = (used.get(heading) ?? 0) + 1
    used.set(heading, seq)
    const end = starts[i + 1]?.line ?? lines.length
    const text = lines.slice(line, end).join('\n').trim()
    return { id: 's-' + fingerprint(heading + '\n' + seq).slice(0, 20), heading,
      startLine: line + 1, endLine: end, sha256: fingerprint(text),
      publicSourceIds: [], reuse: 'text-only' }
  })
}

export function handoffData(database: AppDatabase, article: Article) {
  const body = textOnly(article.rawMarkdown)
  const confirmed = new Set(database.workflow.factConfirmations(article.currentVersionId))
  const numbers = extractFactCandidates(article.rawMarkdown, FACT_LIMIT + 1)
  const unresolved = numbers.filter(item => !confirmed.has(item.key))
  const reviews = database.listReviewTasks(article.id).filter(task => task.articleVersionId === article.currentVersionId)
  const facts = reviews.flatMap(task => task.opinions.flatMap(opinion => opinion.problems))
    .filter(problem => problem.reviewKind === 'fact' && !confirmed.has('review:' + problem.id))
  const pending: string[] = []
  if (unresolved.length) pending.push(numbers.length > FACT_LIMIT ? '数字核对未覆盖全文，请人工检查' : '有 ' + unresolved.length + ' 处数字待核对')
  if (facts.length) pending.push('有 ' + facts.length + ' 条事实意见待核对')
  if (keepLines(article.briefSummary).some(line => !body.includes(line))) pending.push('未包含全部逐字保留内容')
  if (article.reviewCandidateOf || article.references.some(ref => ref.sourceType === 'article'))
    pending.push('备选稿仅供审阅，请回原文确认')
  if (article.status !== 'locked') pending.push('原稿尚未锁定')
  const manifest = {
    schema: 1, articleId: article.id, versionId: article.currentVersionId, versionNumber: article.versionCount,
    status: pending.length ? 'draft' as const : 'approved' as const, body: 'article.md', bodySha256: fingerprint(body),
    genre: article.briefSummary?.genre, sections: sectionIndex(body),
    allowedAssets: [], pending, publishAuthorized: false
  }
  return { body, manifest }
}

export async function writeHandoff(database: AppDatabase, directory: string, articleId: string, versionId: string) {
  const read = () => {
    database.workflow.assertCurrentSavedVersion(articleId, versionId)
    const article = database.getArticle(articleId)
    if (!article) throw new Error('原稿已删除')
    return handoffData(database, article)
  }
  const { body, manifest } = read()
  const json = JSON.stringify(manifest, null, 2)
  await mkdir(directory, { recursive: true })
  const staging = await mkdtemp(join(directory, '.hf-tmp-'))
  const target = join(directory, '母稿-' + articleId.slice(0, 8) + '-V' + manifest.versionNumber + '-' + staging.slice(-6))
  try {
    await writeFile(join(staging, 'article.md'), body, { flag: 'wx' })
    await writeFile(join(staging, 'handoff.json'), json, { flag: 'wx' })
    if (JSON.stringify(read().manifest, null, 2) !== json) throw new Error('核对状态已变化，请重新导出')
    await rename(staging, target)
    return { path: target, handoffStatus: manifest.status, pendingCount: manifest.pending.length }
  } catch (error) {
    await rm(staging, { recursive: true, force: true })
    throw error
  }
}
