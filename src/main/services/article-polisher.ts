/**
 * 文风体检自动修正循环（Agent 化写作的第一段闭环）。
 *
 * 流程：初检 → 有 medium/high 问题时把体检意见作为修改指令交给模型改写 → 复检，
 * 复检问题数减少才接受（防退化），否则保留原文并停止；最多 POLISH_MAX_ROUNDS 轮。
 * 与评审链路的分工：这里是生成侧的自动兜底（无人工闸门的自动循环），因此
 * - 只允许确定性问题进指令（article-checker 的机器可复现结论，不含模型主观意见）；
 * - 有轮次上限与防退化保护，最坏情况等价于"没开体检"；
 * - 改写调用失败一律优雅降级保留原稿，绝不因体检修正把一次成功生成变成失败。
 */

import { runArticleChecks } from './article-checker.js'
import type { ArticleCheckReport } from './article-checker.js'
import { isCancelledError } from '../gateway/types.js'
import { extractFactCandidates } from '../../shared/fact-candidates.js'

export const POLISH_MAX_ROUNDS = 2

export interface PolishRound {
  round: number
  /** 本轮改写前的问题数（仅 medium 和 high 级文风问题） */
  beforeCount: number
  /** 本轮改写后的问题数 */
  afterCount: number
  /** 改写是否被接受（问题数下降且改写产物合法） */
  improved: boolean
  protectedChange?: boolean
}

export interface PolishOutcome {
  markdown: string
  rounds: PolishRound[]
  /** 结束时的体检报告（基于最终采用的文本） */
  finalReport: ArticleCheckReport
  /** 给人看的一句话轨迹，无需修正时为空串 */
  summary: string
}

export interface PolishDeps {
  /** 按体检意见改写全文；实现方负责模型调用（含 provider/model/maxTokens/超时与重试） */
  callRevise(markdown: string, instruction: string): Promise<string>
  /** 可选：本次生成送入模型的素材片段，用于联动检测无依据数字/比例 */
  keep?: string[]
  evidenceFragments?: Array<{ text: string }>
}

function snapshot(markdown: string) {
  const report = runArticleChecks(markdown)
  return { report, count: report.findings.filter(finding => finding.severity !== 'low').length }
}

// 只提示作者核对。缺少完全相同的字串可能是计算、单位换算或引述口径不同。
function factNotice(markdown: string, fragments?: Array<{ text: string }>): string {
  if (!fragments) return ''
  const pending = extractFactCandidates(markdown).some(({ token }) =>
    /%|％|百分之|万|亿|倍|元|小时|分钟|秒|个百分点/.test(token) && !fragments.some(item => item.text.includes(token)))
  return pending ? '有数值未在素材中找到相同写法，请在「事实核对」中检查来源或推算过程' : ''
}

// 逐句保留量化陈述、直接引文和关键限定。此处不受核对面板显示条数限制。
function protectedContent(markdown: string): string[] {
  return markdown.split(/(?<=[。！？!?；])|\r?\n/u).map(text => text.trim()).filter(text =>
    /^#{1,6}\s+|[0-9０-９]|[“”「」『』"]|https?:|仅在|仅限|除非|前提是|不代表|不能|未必|并不|不一定|尚未|未经|不足以|无法证明|不适用|不得|并非|可能|假设|据称|实测|保证|必然|导致|证实/u.test(text)
    || extractFactCandidates(text, 1).length > 0)
}

export function buildPolishInstruction(report: ArticleCheckReport): string {
  const items = report.findings
    .filter((finding) => finding.severity !== 'low')
    .map((finding, index) => `${index + 1}. 位置：${finding.position}｜问题：${finding.issue}｜建议：${finding.suggestion}`)
  return [
    '只处理列出的文风问题。逐字保留标题、含数值的句子、引用、来源和关键限定条件。不要改变结论、增删事实或引入新承诺。',
    ...items,
    '输出完整 Markdown 成稿（以一级标题开始），不要输出解释或 diff。'
  ].join('\n')
}

export async function polishMarkdown(markdown: string, deps: PolishDeps, maxRounds: number = POLISH_MAX_ROUNDS): Promise<PolishOutcome> {
  let current = markdown
  let state = snapshot(current)
  if (!state.count) return { markdown, rounds: [], finalReport: state.report, summary: factNotice(current, deps.evidenceFragments) }
  const keep = protectedContent(markdown)

  const rounds: PolishRound[] = []
  for (let round = 1; round <= maxRounds; round += 1) {
    let revised: string
    try {
      revised = normalizePolished(await deps.callRevise(current, buildPolishInstruction(state.report)), current)
    } catch (error) {
      if (isCancelledError(error)) throw error
      // 改写调用失败或产物不合法：保留当前文本，停止循环（优雅降级，绝不影响生成主流程）
      break
    }
    const next = snapshot(revised)
    const after = protectedContent(revised)
    const protectedChange = keep.length !== after.length || keep.some((line, i) => line !== after[i]) ||
      (deps.keep ?? []).some(line => current.includes(line) && !revised.includes(line))
    const improved = !protectedChange && next.count < state.count
    rounds.push({ round, beforeCount: state.count, afterCount: next.count, improved, protectedChange })
    if (!improved) break
    current = revised
    state = next
    if (!state.count) break
  }

  const summary = rounds.at(-1)?.protectedChange
    ? '文风体检自动修正触及标题、数据、引用或关键限定，已保留本轮修改前的版本'
    : rounds.length
    ? `文风体检自动修正 ${rounds.length} 轮（${rounds.map((item) => `第${item.round}轮 ${item.beforeCount}→${item.afterCount} 处`).join('，')}）${state.count ? '，仍有遗留可在评审中处理' : '，已达标'}`
    : ''
  return { markdown: current, rounds, finalReport: state.report, summary: [summary, factNotice(current, deps.evidenceFragments)].filter(Boolean).join('。') }
}

/** 改写产物必须是合法成稿；异常时抛错由调用方按"本轮失败"处理 */
function normalizePolished(content: string, fallback: string): string {
  const fenced = content.trim().match(/^```(?:markdown|md)?\s*([\s\S]*?)```$/i)?.[1]
  const markdown = (fenced ?? content).trim()
  if (!/^#\s+\S/.test(markdown)) throw new Error('polish output is not a markdown article')
  // 明显截断（比原稿少一大截）视作失败，保留原稿更安全
  if (markdown.length < fallback.length * 0.5) throw new Error('polish output looks truncated')
  return markdown
}
