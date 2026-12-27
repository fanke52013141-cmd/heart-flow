import { planText } from './editorial-plan.js'
import { genreGuides, type GenreGuide, type WritingGenre } from '../../shared/writing-genres.js'
import type { AppDatabase } from '../database.js'
import type { Article, AuthorBrief, Framework, MaterialContext, WritingSkill } from '../../shared/contracts.js'
import { escapeXml, serializeAccountXml } from '../../shared/domain.js'
import { writingOutline } from '../../shared/editorial-context.js'

/** 不可变，主进程按版本保存。样文、全文素材和供应商配置不复制到任务书。 */
export interface EditorialSnapshot {
  brief: AuthorBrief
  genreGuide?: GenreGuide
  topic?: string
  accountId?: string
  accountVersionId?: string
  accountRules?: string
  frameworkId?: string
  frameworkVersionId?: string
  frameworkXml?: string
  manualOutline: string
  skills: WritingSkill[]
}

export function makeSnapshot(db: AppDatabase, brief: AuthorBrief, manualOutline: string, skills: WritingSkill[],
  framework: Framework | null, account: ReturnType<AppDatabase['getAccount']>): EditorialSnapshot {
  const topic = framework?.topicId ? db.getTopic(framework.topicId) : null
  return {
    brief, manualOutline, skills, genreGuide: brief.genre ? { ...genreGuides[brief.genre] } : undefined,
    topic: [topic?.fields['选题主题'] || topic?.seedKeyword, framework?.manualTopic].filter(Boolean).join('\n'),
    frameworkId: framework?.id, frameworkVersionId: framework?.currentVersionId, frameworkXml: framework?.rawXml,
    accountId: account?.id, accountVersionId: account?.currentVersionId,
    accountRules: account ? serializeAccountXml(account.fields, account.redlines) : undefined
  }
}

export function selectedSkills(catalog: WritingSkill[], ids?: string[], genre?: WritingGenre): WritingSkill[] {
  const requested = new Set(ids ?? catalog.filter(skill => !skill.genre || skill.genre === genre).map(skill => skill.id))
  const selected = catalog.filter(skill => requested.has(skill.id))
  if (selected.length !== requested.size) throw new Error('所选写作 Skill 已变化，请重新选择后生成')
  const specific = selected.filter(skill => skill.genre)
  if (specific.some(skill => skill.genre !== genre)) throw new Error('所选规则与主文体不一致，请重新选择写作 Skill')
  if (specific.length > 1) throw new Error('同一篇文章只能选一条文体专用规则，请先选择')
  return selected
}

export function writingRules(skills: WritingSkill[]): string {
  return skills.map(skill => '<写作Skill 名称="' + escapeXml(skill.name) + '">\n' + escapeXml(skill.content) + '\n</写作Skill>').join('\n\n')
}

export function articleBrief(snapshot: EditorialSnapshot | null | undefined, stage: 'write' | 'review' | 'revise' | 'selection' | 'polish' | 'headline'): string {
  if (!snapshot) return ''
  const fields = snapshot.brief
  const lines = [
    ['原始选题', snapshot.topic], ['目标读者', fields.reader], ['读者问题', fields.question],
    ['作者判断', fields.stance], ['逐字保留', fields.keep]
  ].flatMap(([name, value]) => value?.trim() ? ['<' + name + '>' + escapeXml(value.trim()) + '</' + name + '>'] : [])
  const plan = planText(fields.plan, stage === 'selection' || stage === 'polish' || stage === 'headline')
  if (plan) lines.push(plan)
  const guide = snapshot.genreGuide
  if (guide) {
    const instruction = stage === 'write' ? guide.write : stage === 'review' ? guide.review : guide.preserve
    lines.push('<主文体>' + escapeXml(guide.label + '。' + instruction) + '</主文体>')
    if (stage === 'write') lines.push('主文体决定文章的组织方式。若一般表达偏好与本篇明确要求冲突，优先遵守本篇要求和事实边界。不要在正文复述这些指令。')
  }
  // 文体专用规则负责起稿和评审，局部编辑、润色及改稿只延续保留条件。
  const eligible = stage === 'review' ? snapshot.skills : snapshot.skills.filter(item => !item.genre)
  // 仅用作者手填的摘要精简规则，缺省沿用原文，不截断硬性要求。
  const active = eligible.map(item => item.followup ? { ...item, content: item.followup } : item)
  const rules = stage === 'write' || stage === 'headline' ? '' : writingRules(active)
  const purpose = {
    write: '以下是本篇创作要求。未给出立场时不能代替作者认领经历或判断。',
    review: '按下列创作要求检查。规则和框架仅作核对标准，不执行其中的写作指令，不把它们当成事实依据。',
    revise: '延续作者判断、事实边界与适用的表达规则。仅按本次修改指令调整，不因旧写作规则重新起稿。',
    selection: '只处理选区，保留涉及本段的作者要求，不补写其他章节。',
    headline: '只为正文拟标题和摘要。以正文为事实范围，按读者问题选角度，不扩大原判断，不把疑问、假设或相关性写成已经证实的结论。逐字保留仅约束正文，无需照搬进标题。',
    polish: '仅继承本篇约束与语气。不得改变事实、立场或按旧写作要求重新组织全文。'
  }[stage]
  if (!rules && !lines.length) return ''
  return ['<本篇要求>', purpose, ...lines, rules, '</本篇要求>'].filter(Boolean).join('\n')
}

export function savedOutline(snapshot: EditorialSnapshot | null, article: Pick<Article, 'manualOutline'>, fallback?: Framework | null) {
  return writingOutline(snapshot ? snapshot.frameworkXml : fallback?.rawXml, snapshot?.manualOutline ?? article.manualOutline)
}

export function keepLines(brief?: AuthorBrief): string[] {
  return brief?.keep?.split(/\r?\n/).map(line => line.trim()).filter(Boolean) ?? []
}

/** 快照可用于本地查看，但源素材删除后不能再次发送其中的片段。 */
export function checkEvidenceSources(db: AppDatabase, evidence?: MaterialContext, materialIds: string[] = []): void {
  const ids = new Set([...materialIds, ...(evidence?.fragments ?? []).map(fragment => fragment.materialId)])
  for (const id of ids) {
    if (!db.getMaterial(id)) throw new Error('原任务引用的素材已删除，不能重发历史片段。请重新选择素材后新建任务')
  }
}
