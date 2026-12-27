import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppDatabase } from '../src/main/database.js'
import type { ModelGateway } from '../src/main/gateway/model-gateway.js'
import { analysePlan, planText } from '../src/main/services/editorial-plan.js'
import { buildMaterialContext, contextBudget, fitOutput } from '../src/main/services/material-context.js'
import { blockers, dimensions, planIssues, qualityScore, type QualityRecord } from '../src/shared/editorial-quality.js'

const dbs: AppDatabase[] = []
function createDb() {
  const db = new AppDatabase(':memory:')
  dbs.push(db)
  return db
}
afterEach(() => { while (dbs.length) dbs.pop()!.close() })
const ratings = { gain: 5, depth: 5, accuracy: 5, utility: 5, voice: 5, structure: 5, language: 5 }
const plan = { known: '已有判断', gain: '新增动作', claim: '范围<甲>', proof: '依据位置', counter: '可能例外', limit: '仅作练习' }
const input = { topic: '新练习', providerId: 'test', model: 'test', materialIds: [] }

describe('稿件质量评测', () => {
  it('七项权重与评分取值', () => {
    expect(qualityScore(ratings)).toBe(100)
    for (const [key,, weight] of dimensions) {
      expect(qualityScore({ ...ratings, [key]: 0 })).toBe(100 - weight)
      for (const score of [-1, 6, 4.5, NaN, undefined]) expect(() => qualityScore({ ...ratings, [key]: score })).toThrow()
    }
  })
  it('满分不能覆盖重大错误，版本间独立保存，删除文章不留下记录', () => {
    const db = createDb()
    const old = db.saveArticle({ rawMarkdown: '# 第一次', manualOutline: '', materialIds: [], status: 'draft', source: 'manual' })
    const record: QualityRecord = { articleId: old.id, versionId: old.currentVersionId, ratings, critical: [], decision: '可直接采用', note: '能复述结论' }
    for (const issue of blockers) expect(() => db.workflow.rate({ ...record, critical: [issue] })).toThrow('重大')
    expect(db.workflow.quality(old.id)).toEqual([])
    expect(db.workflow.rate(record)).toEqual([record])
    const changed = db.saveArticle({ ...old, rawMarkdown: '# 第二次', source: 'manual' })
    expect(() => db.workflow.rate(record)).toThrow('已有新版本')
    const next: QualityRecord = { ...record, versionId: changed.currentVersionId, decision: '修改后可用', critical: ['重大事实错误'] }
    expect(db.workflow.rate(next)).toEqual([next, record])
    expect(db.workflow.rate({ ...next, minutes: 0 })).toEqual([{ ...next, minutes: 0 }, record])
    db.removeArticle(old.id)
    expect(db['db'].prepare('SELECT * FROM editorial_quality').all()).toEqual([])
  })
})
describe('价值分析与材料预算', () => {
  it('本地检查能区分新增价值和复述，局部任务只需主张与边界', () => {
    expect(planIssues(plan, 1)).toEqual([])
    expect(planIssues({ ...plan, gain: plan.known }, 0)).toHaveLength(2)
    expect(planText(plan)).toContain(plan.counter)
    const compact = planText(plan, true)
    expect(compact).toContain('范围&lt;甲&gt;')
    expect(compact).toContain(plan.limit)
    expect(compact).not.toContain(plan.proof)
  })
  it('分析按次请求，拒绝缺项和已删除素材，不重试', async () => {
    const db = createDb()
    const chat = vi.fn().mockResolvedValueOnce({ content: JSON.stringify(plan) }).mockResolvedValueOnce({ content: '{}' })
    const gateway = { chat } as unknown as ModelGateway
    await expect(analysePlan(db, gateway, input)).resolves.toEqual(plan)
    expect(chat.mock.calls[0][1].singleAttempt).toBe(true)
    await expect(analysePlan(db, gateway, input)).rejects.toThrow('保留原有内容')
    await expect(analysePlan(db, gateway, { ...input, materialIds: [crypto.randomUUID()] })).rejects.toThrow('重新选择')
    expect(chat).toHaveBeenCalledTimes(2)
  })
  it('勘误完整优先，哪怕关键词命中背景也不能挤掉更正', () => {
    const db = createDb()
    const old = db.addManualMaterial({ title: '旧口径', summary: '重复样本'.repeat(60) })
    const correction = db.addManualMaterial({ title: '新口径', summary: '剔除两份无效记录。' })
    const tags = { [old.id]: '背景', [correction.id]: '勘误' } as const
    const result = buildMaterialContext(db, [old, correction], '重复样本', 400, tags)
    expect(result.fragments.map(x => x.materialId)).toEqual([correction.id])
    expect(result.text.length).toBeLessThanOrEqual(400)
    expect(result.text).toContain('用途="勘误"')
    expect(result.omittedChars).toBe(old.summary.length)
    const long = { ...correction, summary: '补充'.repeat(980) }
    expect(() => buildMaterialContext(db, [old, long], '补充', 1550, tags)).toThrow('勘误')
  })
  it('小窗口收缩输出，素材、固定输入、输出和余量之和不超预算', () => {
    const db = { listProviderModels: () => [{ modelId: 'm', contextLimit: 8192 }] } as unknown as AppDatabase
    const base = '稿'.repeat(2000)
    const output = fitOutput(db, 'p', 'm', base, 16000, true)
    const remaining = contextBudget(db, 'p', 'm', base, output)
    expect(remaining).toBeGreaterThanOrEqual(1000)
    expect(output + remaining + base.length + 1500).toBe(8192)
    expect(() => fitOutput(db, 'p', 'm', base.repeat(4), 16000)).toThrow('上下文预算')
  })
})
