import type { Article } from './contracts.js'
import type { WritingGenre } from './writing-genres.js'
import { diffLines, type DiffLine } from './text-diff.js'

export const intentNames = ['concise', 'plain', 'measured', 'direct', 'short', 'concrete', 'caseFirst', 'tradeoff', 'mechanism', 'boundary'] as const
export type Intent = typeof intentNames[number]
export const intents: Record<Intent, { label: string; rule: string }> = {
  caseFirst: { label: '从案例切入', rule: '开头优先用素材中可核实的具体场景，省去泛泛的背景铺垫。缺少案例时从读者的问题进入。' },
  tradeoff: { label: '写清取舍', rule: '给出建议时说明代价和改变判断的条件，不替作者决定立场。' },
  mechanism: { label: '补足推理', rule: '从证据到判断之间补齐必要的中间推理，不能凭空补充依据。' },
  boundary: { label: '保留边界', rule: '提出结论时紧邻说明它成立的前提和例外，不把个案泛化。' },
  concise: { label: '删去重复', rule: '相邻句表达同一意思时合并，保留必要前提和例外。' },
  plain: { label: '减少套话', rule: '删去空泛铺垫和口号，让句子直接交代具体内容。' },
  measured: { label: '语气克制', rule: '避免无依据的绝对化措辞，按证据强度表达判断。' },
  direct: { label: '标题直说主题', rule: '标题优先点明具体问题或结果，不靠悬念和夸张吸引点击。' },
  short: { label: '拆分长句', rule: '长句中有多层意思时分开表达，保留逻辑关系。' },
  concrete: { label: '说清具体动作', rule: '用素材已有的动作和可观察结果解释抽象建议，不补编案例。' }
}
export const scopes = ['account', 'article', 'ignore'] as const
export const stages = ['write', 'revise', 'both'] as const
export interface PreferenceInput {
  accountId: string
  articleId: string
  fromId: string
  versionId: string
  changeIndex: number
  intent: Intent
  scope: typeof scopes[number]
  stage: typeof stages[number]
  genre?: WritingGenre
}
export interface EditingPreference extends PreferenceInput {
  id: string
  enabled: boolean
  versionNumber: number
  fromNumber: number
}
export interface PreferenceSwitch { accountId: string; id: string; enabled: boolean }

// 只分析明确保存的手改，或已由作者采纳到原文的版本。
export function preferenceIssue(article: Article, fromId: string): string {
  if (!article.accountId) return '稿件未关联账号，不记录长期偏好。'
  if (article.reviewCandidateOf || article.references.some(ref => ref.sourceType === 'article'))
    return '请在原稿采纳后再记录偏好。'
  const current = article.versions.find(item => item.id === article.currentVersionId)
  const before = article.versions.find(item => item.id === fromId)
  if (!current || !before || before.versionNumber >= current.versionNumber) return '请选择较早的已保存版本。'
  if (current.source !== 'manual' && !(current.source === 'revise' && current.instruction?.startsWith('采纳备选稿 ')))
    return '仅从已保存的手动编辑或明确采纳的版本记录偏好。'
  return ''
}

export function preferenceChanges(rows: DiffLine[]) {
  const changes: { before: string; after: string; intent: Intent; sensitive: boolean }[] = []
  for (let i = 0; i < rows.length;) {
    if (rows[i].kind === 'equal') { i++; continue }
    const start = i
    while (i < rows.length && rows[i].kind !== 'equal') i++
    // 多行替换无法可靠地推断句子对应关系。
    const pair = rows.slice(start, i).filter(row => row.text.trim())
    if (pair.length !== 2 || pair[0].kind !== 'removed' || pair[1].kind !== 'added') continue
    const before = pair[0].text.trim()
    const after = pair[1].text.trim()
    if (before === after || before.length > 500 || after.length > 500) continue
    const sensitive = /[0-9０-９“”「」『』"‘’]|[一二三四五六七八九十百千万亿两]+(?:年|月|天|次|人|元|秒|个|成|倍)|百分之|亲历|亲测|我曾|我在|据称|根据|研究表明|https?:/i.test(before + after)
    const intent: Intent = /^#{1,6}\s/.test(before) ? 'direct'
      : /在.+情况下|仅当|前提是|除非/.test(after) ? 'boundary'
      : /代价|取舍|权衡/.test(after) ? 'tradeoff'
      : /举个例子|比如|假设/.test(after) ? 'caseFirst'
      : /一定|必须|绝对|必然|所有人|肯定/.test(before) ? 'measured'
      : /众所周知|总而言之|综上所述|在当今|值得注意/.test(before) ? 'plain'
      : after.split(/[。！？]/).length > before.split(/[。！？]/).length ? 'short'
      : after.length < before.length ? 'concise' : 'concrete'
    changes.push({ before, after, intent, sensitive })
  }
  return changes
}

export function validatePreference(article: Article, input: PreferenceInput) {
  if (article.id !== input.articleId || article.accountId !== input.accountId || article.currentVersionId !== input.versionId)
    throw new Error('稿件版本或账号已变化，请重新对比')
  const issue = preferenceIssue(article, input.fromId)
  if (issue) throw new Error(issue)
  const before = article.versions.find(item => item.id === input.fromId)!
  const change = preferenceChanges(diffLines(before.rawMarkdown, article.rawMarkdown))[input.changeIndex]
  if (!change) throw new Error('找不到可确认的单行替换')
  if (change.sensitive && input.scope === 'account') throw new Error('涉及数字、引文或经历的改动不能作为账号偏好')
  if (input.genre && input.genre !== article.briefSummary?.genre) throw new Error('文体与原稿不一致')
  if (input.scope !== 'account' && input.stage !== 'revise') throw new Error('本篇选择仅适用于改稿')
}

export function applicablePreferences(items: EditingPreference[], stage: 'write' | 'revise', genre?: WritingGenre, articleId?: string) {
  const active = items.filter(item => item.enabled && (!item.genre || item.genre === genre)
    && (item.stage === 'both' || item.stage === stage) && (item.scope === 'account' || item.articleId === articleId))
  const blocked = new Set(active.filter(item => item.scope === 'ignore').map(item => item.intent))
  const seen = new Set<Intent>()
  return active.filter(item => {
    if (blocked.has(item.intent) || seen.has(item.intent)) return false
    seen.add(item.intent)
    return true
  })
}

export function preferenceText(items: EditingPreference[]) {
  if (!items.length) return ''
  return ['<表达偏好>', '仅在本次任务范围内使用，作者本篇要求、事实和逐字保留优先。',
    ...items.map(item => intents[item.intent].rule), '</表达偏好>'].join('\n')
}
