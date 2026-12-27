import type { DiffLine } from './text-diff.js'
import type { RevisionItem, Article, ReviewProblem, ReviewTask } from './contracts.js'

/** A candidate retains the version used to create it even after manual edits. */
export function candidateBaselineIssue(original: Article, candidate: Article): string {
  const origin = candidate.references.find(ref => ref.sourceType === 'article' && ref.sourceId === original.id)
  if (original.id === candidate.id || !origin) return '该候选不属于原文章'
  if (origin.sourceVersionId !== original.currentVersionId) {
    const version = original.versions.find(item => item.id === origin.sourceVersionId)
    return `备选稿基于${version ? '第 ' + version.versionNumber + ' 版' : '旧版原文'}，原文已更新到第 ${original.versionCount} 版。可参考差异，请按新版重新评审或改稿。`
  }
  return ''
}

/** 只对主进程确认可以唯一定位的普通表达意见开放批量勾选。 */
export function canBatchSelect(problem: Omit<ReviewProblem, 'id'>): boolean {
  return problem.selection === 'ordinary' && problem.reviewKind === 'style' &&
    problem.severity !== 'high' && !problem.isManual && !!problem.anchor?.trim()
}

export function selectedReviewProblems(task: ReviewTask) {
  return task.opinions.flatMap(opinion => opinion.problems.filter(problem => problem.adopted))
}

/** Require an exact, unique match both before and after editing. Never guess by section number. */
export function reviewAnchorLocation(anchor: string | undefined, source: string, draft: string, stale: boolean) {
  if (stale) return { reason: '旧版意见，仅供参考' }
  if (!anchor?.trim()) return { reason: '未提供可定位的原文' }
  const start = draft.indexOf(anchor)
  const originalIndex = source.indexOf(anchor)
  if (start < 0 || originalIndex < 0) return { reason: '原文已变化，仅供参考' }
  if (draft.indexOf(anchor, start + 1) !== -1 || source.indexOf(anchor, originalIndex + 1) !== -1)
    return { reason: '原文出现多次，需手动核对' }
  return { start, end: start + anchor.length }
}

/** 按同一段增删定位候选文本。无法精确对应时保留待核，不能把删掉问题句当作解决。 */
export function compareRevisionItems(items: RevisionItem[], original: string, candidate: string, rows: DiffLine[]): Array<RevisionItem & { result: string; after?: string }> {
  return items.map(item => {
    const anchor = item.anchor?.trim()
    if (!anchor || reviewAnchorLocation(anchor, original, original, false).start === undefined)
      return { ...item, result: '原文不能唯一定位，请人工核对' }
    if (candidate.includes(anchor)) return { ...item, result: '原句仍在，请核对上下文' }
    const index = rows.findIndex(row => row.kind === 'removed' && row.text.includes(anchor))
    if (index === -1) return { ...item, result: '原句已变化，请核对改动范围' }
    let end = index
    while (end < rows.length && rows[end].kind === 'removed') end++
    if (rows[index - 1]?.kind === 'removed' || end !== index + 1 || rows[end + 1]?.kind === 'added')
      return { ...item, result: '涉及多行改动，请对照全文' }
    const line = rows[end]?.kind === 'added' && rows[end].text.trim()
    return line ? { ...item, result: '对应行已改，待确认', after: line }
      : { ...item, result: '原句被移除，请确认没有遗漏内容' }
  })
}
