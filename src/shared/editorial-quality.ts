import type { WritingGenre } from './writing-genres.js'

export const dimensions = [
  ['gain', '信息增量', 20, '读者原来不知道的判断或方法是什么？'],
  ['depth', '思考深度', 20, '有依据、推理过程、反例和成立条件吗？'],
  ['accuracy', '事实准确', 15, '事实、引文和数字能回到来源吗？'],
  ['utility', '读者价值', 15, '读者能完成哪个决定或操作？'],
  ['voice', '作者辨识度', 10, '体现了作者自己的判断和表达吗？'],
  ['structure', '结构节奏', 10, '章节推进是否自然，能删去哪些重复？'],
  ['language', '语言质量', 10, '用词是否准确、自然、简洁？']
] as const
export const blockers = ['重大事实错误', '虚构作者经历', '歪曲作者立场'] as const
export const decisions = ['不采纳', '修改后可用', '可直接采用'] as const
export type ScoreKey = typeof dimensions[number][0]
export interface QualityRecord {
  articleId: string
  versionId: string
  ratings: Record<ScoreKey, number>
  critical: typeof blockers[number][]
  decision: typeof decisions[number]
  minutes?: number
  note: string
}
export function qualityScore(ratings: QualityRecord['ratings']) {
  return Math.round(dimensions.reduce((sum, [key,,weight]) => {
    if (!Number.isInteger(ratings[key]) || ratings[key] < 0 || ratings[key] > 5) throw Error('七项均需评 0 到 5 分')
    return sum + ratings[key] * weight / 5
  }, 0))
}

export const planFields = [
  ['known', '读者已知', '读者已经知道什么，不必重复解释'],
  ['gain', '新增价值', '读完能多做出哪一个判断或动作'],
  ['claim', '核心主张', '这篇文章具体要说明什么'],
  ['proof', '案例与依据', '哪份资料或哪段经验能支撑主张'],
  ['counter', '最强反例', '什么证据或情形会改变判断'],
  ['limit', '成立条件', '适用范围、例外或仍待补证的地方']
] as const
export type PlanKey = typeof planFields[number][0]
export type EditorialPlan = Partial<Record<PlanKey, string>>
export const purposes = ['依据', '案例', '反例', '个人经历', '勘误', '背景'] as const
export type Purpose = typeof purposes[number]
export type Purposes = Record<string, Purpose>
export interface PlanRequest {
  topic: string
  question?: string
  reader?: string
  stance?: string
  genre?: WritingGenre
  materialIds: string[]
  purposes?: Purposes
  providerId: string
  model: string
}
export function planIssues(plan: EditorialPlan, materialCount: number) {
  const gaps: string[] = []
  if (!plan.gain?.trim()) gaps.push('还没写出读者能带走的新判断或动作')
  else if (plan.gain.trim() === plan.known?.trim()) gaps.push('新增价值和读者已知内容相同')
  if (!plan.claim?.trim()) gaps.push('主张尚不明确')
  if (!plan.proof?.trim()) gaps.push('尚未把依据对应到主张')
  if (!materialCount) gaps.push('未附素材，不能据此声称实测')
  if (!plan.counter?.trim() || !plan.limit?.trim()) gaps.push('反例或结论边界待补充')
  return gaps
}

export const editorRoles = [
  ['总编辑', '判断文章承诺是否兑现，指出最影响发表的遗漏或缺少信息增量的位置。不要为凑数修改措辞。'],
  ['事实编辑', '核对材料来源、时间、数字、单位、分母和引文。重算推导值，区分素材未直接写出与计算错误。证据不足时标待核查。'],
  ['逻辑编辑', '从主张沿证据追到结论，查隐含前提、最强反例、混杂变量与反向因果。保留作者有依据的明确取舍，不要求机械中立。'],
  ['目标读者', '按文中指定读者的已有知识试读，指出第一处看不懂、无法继续执行或不能判断的具体位置和最低限度的补充。'],
  ['风格编辑', '对照作者本篇表达、明确立场和账号红线，查冒充作者经历、空泛表态和突兀换口吻。避免统一成个人偏好的语气。'],
  ['精简编辑', '找能明确定位的重复论述和空泛过渡，提出最小删改。禁止删掉支撑结论的依据、例外、数字或保留句。']
] as const
