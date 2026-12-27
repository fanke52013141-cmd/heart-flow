export interface FactCandidate { key: string; token: string; context: string; start: number; end: number }

export const FACT_LIMIT = 100

// 中文数字仅在带单位或显式百分比时提取，避免把普通汉字当作数值。
const amount = /(?:百分之[零〇一二两三四五六七八九十百千万亿点\d.]+|[零〇一二两三四五六七八九十百千万亿]{1,24}(?:点[零〇一二三四五六七八九]{1,16})?(?=元|倍|小时|分钟|秒|天|年|个月|次|人|个百分点)|[零〇一二两三四五六七八九十百千]{1,16}[万亿]|\d+(?:[.,]\d+)*)(?:[ \t]*(?:个百分点|%|％|万元|亿元|万美元|美元|元|万|亿|倍|小时|分钟|秒|个月|年|月|日|天|人|次|岁|家|个))?/g

/** Heuristic only: numbers are prompts for human review, not verified facts. */
export function extractFactCandidates(markdown: string, limit = FACT_LIMIT): FactCandidate[] {
  const out: FactCandidate[] = []
  const linePattern = /[^\n]+/g
  let fence = ''
  for (const line of markdown.matchAll(linePattern)) {
    const text = line[0]
    const fenceMatch = text.match(/^\s*(`{3,}|~{3,})/)
    if (fenceMatch) { if (!fence) fence = fenceMatch[1][0]; else if (fenceMatch[1][0] === fence) fence = ''; continue }
    if (fence) continue
    const prefix = text.match(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)/)?.[0].length ?? 0
    const scan = ' '.repeat(prefix) + text.slice(prefix).replace(/\]\([^)]*\)|`[^`]*`|https?:\/\/[^\s<>"，。]+/gi, value => ' '.repeat(value.length))
    for (const match of scan.matchAll(amount)) {
      const token = match[0]
      const start = (line.index ?? 0) + (match.index ?? 0)
      out.push({ key: `${start}:${token}`, token, context: text.slice(Math.max(0, (match.index ?? 0) - 35), Math.min(text.length, (match.index ?? 0) + token.length + 45)), start, end: start + token.length })
      if (out.length >= limit) return out
    }
  }
  return out
}
