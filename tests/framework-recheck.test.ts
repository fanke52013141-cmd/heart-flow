import { afterEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/database.js'
import { FrameworkGenerator } from '../src/main/services/framework-generator.js'
import { PromptRegistry } from '../src/main/gateway/prompt-registry.js'
import type { ModelGateway } from '../src/main/gateway/model-gateway.js'
import { GatewayError, type UnifiedRequest } from '../src/main/gateway/types.js'

const original = '<框架><标题>整理方法</标题><正文>提出建议</正文></框架>'
const changed = original.replace('提出建议', '分母统一为每分钟，嘉宾差异仍需考虑')
const diagnosis = '- 未统一比较口径\n- 没说明嘉宾不同'
const fixed = { id: 'F1', state: 'fixed', section: '正文', quote: '分母统一为每分钟', reason: '使用相同分母' }
const open = { id: 'F2', state: 'open', reason: '仍需说明差异' }
const report = (...checks: unknown[]) => JSON.stringify({ newRisk: false, checks })
const dbs: AppDatabase[] = []
afterEach(() => { while (dbs.length) dbs.pop()!.close() })

function setup(replies: (string | Error)[], verifySkill = true) {
  const db = new AppDatabase(':memory:')
  dbs.push(db)
  db.saveProvider({
    id: 'p', displayName: '测试', baseUrl: 'http://127.0.0.1:1/v1', defaultModel: 'm', protocol: 'openai-compatible',
    enabled: true, isRelay: false, capabilities: { chat: true, streaming: false, jsonMode: false, vision: false, image: false },
    models: [{ modelId: 'm', displayName: '模拟', reasoningVariants: [], isDefault: true, enabled: true }]
  })
  const template = db.saveFrameworkTemplate({ name: '两段', sections: ['标题', '正文'], isDefault: false })
  const prompts = new PromptRegistry(db)
  prompts.seed()
  const calls: string[] = []
  const gateway = { chat: async (request: UnifiedRequest) => {
    calls.push(JSON.stringify(request.messages))
    const content = replies.shift()
    if (content instanceof Error) throw content
    if (content == null) throw Error('不应额外调用')
    return { content, model: 'm', providerId: 'p', finishReason: 'stop' }
  } } as unknown as ModelGateway
  const generate = (useSkill = true) => new FrameworkGenerator(db, gateway, prompts).generate({
    templateId: template.id, manualTopic: '是否值得采用模板', providerId: 'p', model: 'm', count: 1,
    research: false, materialIds: [], useSkill, verifySkill
  })
  return { db, calls, generate }
}

describe('框架逐项复检', () => {
  it('Q01 原样返回不报改善，保留原问题，跳过复核调用', async () => {
    const { calls, generate } = setup([original, diagnosis, original])
    const result = await generate()
    expect(result.failed).toEqual([])
    expect(calls).toHaveLength(3)
    expect(result.skillTrace?.at(-1)).toMatchObject({ status: 'unchanged', improved: false, issuesFound: 2 })
    expect(result.skillTrace?.at(-1)?.checks?.map(item => item.id)).toEqual(['F1', 'F2'])
  })
  it('Q02 部分解决时保留初版和逐条依据，可查看建议稿', async () => {
    const { calls, generate } = setup([original, diagnosis, changed, report(fixed, open)])
    const result = await generate()
    expect(calls).toHaveLength(4)
    expect(calls[3]).toContain('未统一比较口径')
    expect(result.frameworks[0].sections[1].content).toBe('提出建议')
    const last = result.skillTrace?.at(-1)
    expect(last).toMatchObject({ status: 'open', improved: false, issuesFound: 1 })
    expect(last?.checks?.[0]).toMatchObject({ state: 'fixed', quote: fixed.quote })
    expect(last?.proposal?.[1].content).toContain(fixed.quote)
  })
  it('不能用原章已有的句子证明新稿已修复', async () => {
    const { generate } = setup([original, diagnosis, changed.replace('分母统一', '提出建议，分母统一'),
      report({ ...fixed, quote: '提出建议' }, open)])
    const result = await generate()
    expect(result.skillTrace?.at(-1)).toMatchObject({ status: 'unverified', improved: false })
    expect(result.frameworks[0].sections[1].content).toBe('提出建议')
  })
  it.each([true, false])('逐项已解决时仍检查新增风险 %s', async newRisk => {
    const checks = [fixed, { ...fixed, id: 'F2', quote: '嘉宾差异仍需考虑', reason: '明确嘉宾差异' }]
    const { generate, calls } = setup([original, diagnosis, changed, JSON.stringify({ newRisk, checks })])
    const result = await generate()
    expect(calls).toHaveLength(4)
    expect(result.skillTrace?.at(-1)).toMatchObject({ status: newRisk ? 'risk' : 'verified', improved: !newRisk })
    expect(result.frameworks[0].sections[1].content).toBe(newRisk ? '提出建议' : '分母统一为每分钟，嘉宾差异仍需考虑')
  })
  it.each([report(fixed), report(fixed, fixed), report({ ...fixed, quote: '稿里没有' }, open), 'PASS', '', new Error('超时')])('Q03 复核不完整或不可用时不接受新稿 %s', async response => {
    const { generate } = setup([original, diagnosis, changed, response])
    const result = await generate()
    expect(result.frameworks[0].sections[1].content).toBe('提出建议')
    expect(result.skillTrace?.at(-1)).toMatchObject({ status: 'unverified', improved: false })
    expect(result.skillTrace?.at(-1)?.issuesFound).not.toBe(0)
  })
  it.each(['', 'PASS 但仍有问题', '不能理解', new Error('网络失败')])('Q03 审视异常不能报告零问题 %s', async response => {
    const { generate, calls } = setup([original, response])
    const result = await generate()
    expect(result.frameworks).toHaveLength(1)
    expect(calls).toHaveLength(2)
    expect(result.skillTrace?.at(-1)?.status).toBe('unverified')
    expect(result.skillTrace?.at(-1)?.issuesFound).toBeUndefined()
  })
  it('Q03 取消不写库，不能在修正失败后当作成功', async () => {
    for (const sequence of [[original], [original, diagnosis], [original, diagnosis, changed]]) {
      const { generate, db } = setup([...sequence, new GatewayError('CancelledError', '取消')])
      await expect(generate()).rejects.toMatchObject({ kind: 'CancelledError' })
      expect(db.listFrameworks()).toHaveLength(0)
    }
  })
  it('未授权额外调用时仅展示待核稿，多轮关闭时只生成一次', async () => {
    const { generate, calls } = setup([original, diagnosis, changed], false)
    const result = await generate()
    expect(calls).toHaveLength(3)
    expect(result.skillTrace?.at(-1)).toMatchObject({ status: 'unverified', improved: false })
    const single = setup([original])
    expect((await single.generate(false)).skillTrace).toBeUndefined()
    expect(single.calls).toHaveLength(1)
  })
})
