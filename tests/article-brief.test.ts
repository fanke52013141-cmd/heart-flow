import { applicablePreferences, intents, preferenceChanges, preferenceText, type PreferenceInput } from '../src/shared/editing-preferences.js'
import { diffLines } from '../src/shared/text-diff.js'
import { genreGuides, recommendGenres, writingGenres } from '../src/shared/writing-genres.js'
import { articleBrief } from '../src/main/services/editorial-context-builder.js'
import { afterEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/database.js'
import { ArticleGenerator } from '../src/main/services/article-generator.js'
import type { ModelGateway } from '../src/main/gateway/model-gateway.js'
import type { UnifiedRequest } from '../src/main/gateway/types.js'
import { ReviewService } from '../src/main/services/review-service.js'
import { TitleDigestService } from '../src/main/services/title-digest-service.js'
import { WRITING_SKILLS_SETTING } from '../src/main/repositories/settings-catalog.js'
import { createAccountFields } from '../src/shared/domain.js'
import { makePromptRegistryStub } from './helpers/prompt-registry-stub.js'

const dbs: AppDatabase[] = []
afterEach(() => { while (dbs.length) dbs.pop()!.close() })
const base = { providerId: 'p', model: 'm', count: 1 }
const draft = '# 练习稿\n\n条件仍然成立。\n\n逐字保留的句子。'
const brief = { reader: '读者甲', question: '什么条件下值得做', stance: '先试用再决定<审慎>', keep: '逐字保留的句子。' }
function fixture(replies: (string | Error)[]) {
  const db = new AppDatabase(':memory:')
  dbs.push(db)
  db.saveProvider({ id: 'p', displayName: '内存测试', protocol: 'openai-compatible', defaultModel: 'm', baseUrl: 'http://127.0.0.1:1/v1',
    enabled: true, isRelay: false, capabilities: { chat: true, jsonMode: false, streaming: false, vision: false, image: false },
    models: [{ modelId: 'm', displayName: '测试', enabled: true, isDefault: true, reasoningVariants: [] }] })
  const account = db.saveAccount({ fields: createAccountFields({ 账号名称: '本期账号' }), wizardAnswers: [], status: 'locked', source: 'manual' })
  db.addAccountRedline({ profileId: account.id, kind: 'dont', content: '禁止外推' })
  db.saveAccountStyleSample({ profileId: account.id, title: '例文', tag: '示范', excerpt: '不应给复审的例文' })
  const skills = ['所选规则', '未选规则'].map(content => ({ id: crypto.randomUUID(), name: content, content }))
  db.settings.write(WRITING_SKILLS_SETTING, skills)
  const framework = db.saveManualFramework({ materialIds: [], manualTopic: '本期议题', status: 'draft',
    sections: [{ name: '标题', content: '框架原版' }, { name: '正文', content: '正文要求' }] })
  const input = { ...base, accountId: account.id, frameworkId: framework.id, manualOutline: '当篇补充说明',
    materialIds: [], brief, writingSkillIds: [skills[0].id] }
  const calls: string[] = []
  const chat = async (request: UnifiedRequest) => {
    calls.push(request.messages.map(m => m.content).join('\n'))
    const content = replies.shift()
    if (content instanceof Error) throw content
    if (!content) throw Error('意外的模型请求')
    return { providerId: 'p', model: 'm', content, finishReason: 'stop' }
  }
  const gateway = { chat, chatStream: chat } as unknown as ModelGateway
  const prompts = makePromptRegistryStub()
  const gen = new ArticleGenerator(db, gateway, prompts)
  const review = new ReviewService(db, gateway, gen)
  const title = new TitleDigestService(db, gateway, prompts)
  const role = db.saveReviewRole({ name: '文章试读', systemPrompt: '核对成稿', extractionTag: '评审意见', extractionOccurrence: 'last', dimensions: ['阅读'], sortOrder: 1 })
  const start = (articleId: string) => review.start({ articleId, roleIds: [role.id], fallbackModel: 'm', fallbackProviderId: 'p' })
  return { db, framework, input, skills, calls, gen, start, review, title }
}

describe('本篇要求和写作规则按稿件版本管理', () => {
  it('主张、反例、素材用途跨阶段保留，已选择的短规则只用于后续任务', async () => {
    const { db, gen, input, skills, calls, start } = fixture([draft, '<评审意见>总体建议：可用</评审意见>', draft])
    db.settings.write(WRITING_SKILLS_SETTING, [{ ...skills[0], content: '初稿完整表达要求', followup: '后续简版规则' }])
    const mat = db.addManualMaterial({ title: '对照组', summary: '例外记录' })
    const item = (await gen.generate({ ...input, materialIds: [mat.id], brief: {
      ...input.brief, plan: { claim: '先量化使用频次', counter: '一次任务就结束' }, purposes: { [mat.id]: '反例' }
    } })).articles[0]
    await start(item.id)
    await gen.revise({ articleId: item.id, ...base, instruction: '精简表达', alignFramework: false, revisionMode: 'new-candidates' })
    expect(calls).toHaveLength(3)
    expect(calls[0]).toContain('初稿完整表达要求')
    expect(calls[0]).not.toContain('后续简版规则')
    for (const text of calls.slice(1)) {
      expect(text).toContain('后续简版规则')
      expect(text).not.toContain('初稿完整表达要求')
    }
    for (const text of calls) {
      expect(text).toContain('先量化使用频次')
      expect(text).toContain('一次任务就结束')
      expect(text).toContain('用途="反例"')
    }
  })

  it('Q06、Q07 对照原任务评审，按原规则改稿，手改和采纳延续正确版本', async () => {
    const xml = '<评审意见>位置：正文｜严重程度：低｜问题：措辞冗余｜建议：简化语句｜类型：表达｜原文摘录：条件仍然成立\n位置：正文｜严重程度：中｜问题：推断过度｜建议：不应自动执行｜类型：推断｜原文摘录：条件仍然成立\n总体建议：就这两项</评审意见>'
    const { db, gen, input, framework, calls, review, start, title } = fixture([draft, xml, draft + '\n修订完成。', draft])
    const original = (await gen.generate(input)).articles[0]
    expect(original.briefSummary).toMatchObject({ ...brief, skillNames: ['所选规则'], topic: '本期议题' })
    const source = db.saveArticle({ ...original, rawMarkdown: draft + '\n手改。', source: 'manual' })
    db.saveManualFramework({ ...framework, sections: [{ name: '标题', content: '不应混入新框架' }] })
    db.settings.write(WRITING_SKILLS_SETTING, [{ name: '新配置', id: crypto.randomUUID(), content: '不应混入新配置' }])
    const { task } = await start(source.id)
    const problems = task.opinions.find(item => item.roleId)!.problems
    expect(problems.map(p => p.adopted)).toEqual([true, false])
    db.setReviewTaskProblemsAdopted(task.id, true)
    await expect(review.apply(task.id, 'p', 'm', { selectedProblemIds: problems.map(p => p.id) })).rejects.toThrow('所选意见已变化')
    const candidate = await review.apply(task.id, 'p', 'm', { selectedProblemIds: [problems[0].id] })
    db.setReviewTaskProblemsAdopted(task.id, false)
    expect(db.getArticle(candidate.id)?.revisionItems).toMatchObject([{ id: problems[0].id, anchor: '条件仍然成立' }])
    expect(calls[2]).not.toContain('不应自动执行')
    expect(calls[1]).not.toContain('不应给复审的例文')
    for (const text of calls) {
      for (const marker of ['本期议题', '禁止外推', '框架原版', '当篇补充说明', '所选规则', '读者甲', '先试用再决定&lt;审慎&gt;']) expect(text).toContain(marker)
      expect(text).not.toMatch(/未选规则|不应混入/)
    }
    const adopted = title.adoptCandidate({ articleId: source.id, candidateId: candidate.id, expectedVersionId: source.currentVersionId, expectedCandidateVersionId: candidate.currentVersionId })
    expect(adopted.briefSummary).toEqual(original.briefSummary)
    await gen.revise({ ...base, articleId: adopted.id, alignFramework: false, instruction: '局部编辑', revisionMode: 'new-candidates' })
    expect(calls[3]).toContain('读者甲')
    expect(calls[3]).toContain('所选规则')
    expect(calls[3]).not.toMatch(/框架原版|不应混入|当篇补充说明/)
  })

  it('Q04、Q05 重试沿用原规则，手动提纲不需要已有框架，清空选择不重新追加规则', async () => {
    const { db, input, calls, gen, skills } = fixture([new Error('流式超时'), new Error('普通请求超时'), draft, draft])
    const first = await gen.generate({ ...input, frameworkId: undefined })
    expect(first.failed).toHaveLength(1)
    db.settings.write(WRITING_SKILLS_SETTING, [skills[1]])
    const result = await gen.retry(first.requestId!)
    expect(result.articles[0].briefSummary?.skillNames).toEqual(['所选规则'])
    expect(calls[2]).toContain('当篇补充说明')
    expect(calls[2]).not.toContain('未选规则')
    await expect(gen.generate(input)).rejects.toThrow('重新选择')
    await gen.generate({ ...input, writingSkillIds: [] })
    expect(calls[3]).not.toMatch(/所选规则|未选规则/)
  })

  it.each(['账号', '素材'])('Q05、Q17 删除%s后，重试不会把历史内容发给模型', async source => {
    const { db, input, calls, gen } = fixture([new Error('超时'), new Error('超时'), draft])
    const mat = db.addManualMaterial({ title: '私有素材', summary: '供写作使用的原始材料' })
    const first = await gen.generate({ ...input, materialIds: [mat.id] })
    expect(first.failed).toHaveLength(1)
    if (source === '账号') db.removeAccount(input.accountId)
    else db.removeMaterial(mat.id)
    const result = await gen.retry(first.requestId!)
    expect(result.articles).toHaveLength(0)
    expect(JSON.stringify(result.failed)).toContain(source + '已删除')
    expect(calls).toHaveLength(2)
  })

  it('Q17 评审不重发已删除的素材片段', async () => {
    const { db, input, calls, gen, start } = fixture([draft])
    const mat = db.addManualMaterial({ title: '数据', summary: '供写作使用的原始材料' })
    const first = await gen.generate({ ...input, materialIds: [mat.id] })
    db.removeMaterial(mat.id)
    const result = await start(first.articles[0].id)
    expect(JSON.stringify(result.failed)).toContain('素材已删除')
    expect(calls).toHaveLength(1)
  })

  it('Q07、Q14 润色继承要求和红线，不发送样文，不能删逐字保留句', async () => {
    const original = draft + '\n\n' + '总而言之，我们需要复盘。综上所述，这一点值得注意。'.repeat(10)
    const { gen, input, calls } = fixture([original, '# 练习稿\n\n' + '表达简洁。'.repeat(32)])
    const result = await gen.generate({ ...input, polish: true })
    expect(calls).toHaveLength(2)
    expect(calls[1]).toContain('禁止外推')
    expect(calls[1]).toContain('所选规则')
    expect(calls[1]).not.toMatch(/未选规则|不应给复审的例文/)
    expect(result.articles[0].rawMarkdown).toBe(original)
  })

  it('Q06、Q14 不合要求时改存备选稿。恢复版本取回原要求，跨账号手编不继承', async () => {
    const { gen, input, db, title } = fixture([draft, '# 改稿\n\n删去内容。'])
    const original = (await gen.generate(input)).articles[0]
    const revised = await gen.revise({ ...base, articleId: original.id, alignFramework: true, instruction: '改结尾', revisionMode: 'new-version' })
    expect(revised.articles[0].id).not.toBe(original.id)
    const candidate = revised.articles[0]
    expect(() => title.adoptCandidate({ articleId: original.id, expectedVersionId: original.currentVersionId,
      candidateId: candidate.id, expectedCandidateVersionId: candidate.currentVersionId })).toThrow('逐字保留')
    expect(db.getArticle(original.id)?.currentVersionId).toBe(original.currentVersionId)
    const switched = db.saveArticle({ ...original, accountId: undefined, source: 'manual' })
    expect(switched.briefSummary).toBeUndefined()
    const without = db.restoreArticleVersion(original.id, original.currentVersionId)
    expect(without.briefSummary).toBeUndefined()
    db.saveArticle({ ...original, source: 'manual' })
    const restored = db.restoreArticleVersion(original.id, original.currentVersionId)
    expect(restored.briefSummary).toEqual(original.briefSummary)
  })

  it('Q08 超预算拒绝发送，快照提交失败时文章和规则一同回滚', async () => {
    const { gen, input, db, calls } = fixture([draft])
    await expect(gen.generate({ ...input, manualOutline: '超长'.repeat(15000) })).rejects.toThrow('上下文预算')
    expect(calls).toHaveLength(0)
    db['db'].exec("CREATE TRIGGER interrupt_brief BEFORE INSERT ON article_briefs BEGIN SELECT RAISE(ABORT,'模拟中断'); END")
    const failed = await gen.generate(input)
    expect(failed.failed[0].message).toContain('模拟中断')
    expect(db.listArticles()).toHaveLength(0)
  })
})

describe('按篇文体和专用规则', () => {
  it.each(writingGenres)('Q16 %s 的写作、评审、改稿分别用对应阶段的文本', async genre => {
    const { gen, input, db, calls, skills, start } = fixture([draft, '<评审意见>总体建议：无问题</评审意见>', draft])
    const rule = { id: crypto.randomUUID(), name: '本篇专用', content: '专用标记', genre }
    const other = { ...rule, id: crypto.randomUUID(), content: '其他文体标记', genre: genre === 'tutorial' ? 'analysis' as const : 'tutorial' as const }
    db.settings.write(WRITING_SKILLS_SETTING, [skills[0], rule, other])
    const created = (await gen.generate({ ...input, writingSkillIds: undefined, brief: { ...brief, genre } })).articles[0]
    expect(created.briefSummary).toMatchObject({ genre, skillNames: ['所选规则', '本篇专用'] })
    const guide = genreGuides[genre]
    expect(calls[0]).toContain(guide.write)
    expect(calls[0]).toContain('专用标记')
    db.settings.write(WRITING_SKILLS_SETTING, [other])
    await start(created.id)
    expect(calls[1]).toContain(guide.review)
    expect(calls[1]).toContain('专用标记')
    await gen.revise({ ...base, articleId: created.id, alignFramework: false, instruction: '精简', revisionMode: 'new-candidates' })
    const snap = db.workflow.getArticleBrief(created.currentVersionId)
    for (const text of [calls[2], articleBrief(snap, 'selection'), articleBrief(snap, 'polish')]) {
      expect(text).toContain(guide.preserve)
      expect(text).toContain('所选规则')
      expect(text).not.toContain('专用标记')
    }
    expect(calls[1] + calls[2]).not.toContain(guide.write)
    expect(calls.join('')).not.toContain('其他文体标记')
  })
  it('Q16 禁止冲突文体，不向通用稿混入专用规则，允许只用内置写法', async () => {
    const { gen, input, db, calls, skills } = fixture([draft, draft])
    const special = skills.map(item => ({ ...item, genre: 'analysis' as const }))
    db.settings.write(WRITING_SKILLS_SETTING, special)
    const analysis = { ...input, brief: { genre: 'analysis' as const } }
    await expect(gen.generate({ ...analysis, writingSkillIds: undefined })).rejects.toThrow('只能选一条')
    await expect(gen.generate({ ...analysis, writingSkillIds: special.map(item => item.id) })).rejects.toThrow('只能选一条')
    await expect(gen.generate(input)).rejects.toThrow('不一致')
    expect(calls).toHaveLength(0)
    await gen.generate({ ...input, writingSkillIds: undefined })
    await gen.generate({ ...analysis, writingSkillIds: [] })
    expect(calls.join('')).not.toMatch(/所选规则|未选规则/)
    expect(calls[0]).not.toContain('<主文体>')
    expect(calls[1]).toContain(genreGuides.analysis.write)
  })
  it('标题和摘要承接读者问题与结论边界，不重复加载新写作指令', async () => {
    const { gen, input, title, calls } = fixture([draft, '{"titles":["局限在哪里"],"digest":"读者试用"}'])
    const created = (await gen.generate({ ...input, brief: { ...brief, genre: 'analysis' } })).articles[0]
    await title.generate({ articleId: created.id, model: 'm', providerId: 'p' })
    expect(calls[1]).toContain(brief.question)
    expect(calls[1]).toContain(genreGuides.analysis.preserve)
    expect(calls[1]).not.toContain(genreGuides.analysis.write)
    expect(calls[1]).not.toContain('所选规则')
  })
  it('Q17 重试仍用原专用规则，新稿按最新文体分类', async () => {
    const { gen, input, db, calls, skills } = fixture([new Error('中断'), new Error('中断'), draft, draft])
    const data = { ...input, brief: { genre: 'opinion' as const }, writingSkillIds: undefined }
    db.settings.write(WRITING_SKILLS_SETTING, [{ ...skills[0], genre: 'opinion' }])
    const first = await gen.generate(data)
    db.settings.write(WRITING_SKILLS_SETTING, [{ ...skills[0], genre: 'tutorial' }])
    await gen.retry(first.requestId!)
    await gen.generate(data)
    expect(calls[2]).toContain('所选规则')
    expect(calls[3]).not.toContain('所选规则')
  })
  it.each([
    ['是否值得采用模板', '操作步骤', ['opinion']],
    ['如何配置工作区', '', ['tutorial']],
    ['什么是复利', '', ['explainer']],
    ['', '做一次横向测评', ['analysis']],
    ['要不要做数据分析', '', ['opinion', 'analysis']],
    ['', '讲讲近况', []],
    ['', '不要写观点文，写一篇实操文章', ['tutorial']],
    ['', '不做横向测评', []],
    ['把标题再缩短一点', '', []]
  ] as const)('Q18 只提供可解释建议 %s %s', (question, outline, expected) => {
    expect(recommendGenres(question, outline).map(item => item.genre)).toEqual(expected)
  })
})

describe('Q20 作者从已保存版本确认表达偏好', () => {
  function prepare(replies: (string | Error)[] = []) {
    const setup = fixture(replies)
    const { db, input } = setup
    const create = (after = '保留只在本地显示的原句。') => {
      const before = db.saveArticle({ accountId: input.accountId, materialIds: [], manualOutline: '', status: 'draft', source: 'manual',
        rawMarkdown: '# 稿件\n\n众所周知，保留只在本地显示的原句。' }, { snapshot: {
          brief: { genre: 'opinion' }, accountId: input.accountId, manualOutline: '', skills: []
        } })
      const current = db.saveArticle({ ...before, rawMarkdown: '# 稿件\n\n' + after, source: 'manual' })
      const choice: PreferenceInput = { articleId: current.id, accountId: input.accountId, fromId: before.currentVersionId,
        versionId: current.currentVersionId, intent: 'plain', scope: 'account', stage: 'both', changeIndex: 0, genre: 'opinion' }
      return { current, choice, before }
    }
    return { ...setup, ...create(), create }
  }

  it('手改本身不写入记忆，逐行识别只取明确替换，不猜跨段或移动的内容', () => {
    const { db, current, before, input } = prepare()
    expect(db.workflow.preferences(input.accountId)).toEqual([])
    expect(db.getAccount(input.accountId)?.memories).toEqual([])
    expect(preferenceChanges(diffLines(before.rawMarkdown, current.rawMarkdown))).toMatchObject([{ intent: 'plain', sensitive: false }])
    expect(preferenceChanges(diffLines('甲\n乙', '丙\n丁'))).toEqual([])
    expect(preferenceChanges(diffLines('甲\n乙', '乙\n甲'))).toEqual([])
  })

  it('只把表达意图发给同账号同文体，不发送来源原句或跨阶段借用', async () => {
    const { db, current, choice, input, calls, gen } = prepare([draft, draft, draft, draft])
    db.workflow.savePreference(current, { ...choice, stage: 'write' })
    const opinion = { ...input, brief: { genre: 'opinion' as const } }
    await gen.generate(opinion)
    await gen.generate({ ...opinion, brief: { genre: 'tutorial' } })
    const other = db.saveAccount({ fields: createAccountFields({ 账号名称: '另一个账号' }), wizardAnswers: [], status: 'locked', source: 'manual' })
    const second = await gen.generate({ ...opinion, accountId: other.id })
    expect(second.articles).toHaveLength(1)
    await gen.revise({ ...base, articleId: current.id, alignFramework: false, instruction: '改开头', revisionMode: 'new-candidates' })
    expect(calls).toHaveLength(4)
    expect(calls[0]).toContain(intents.plain.rule)
    expect(calls[0]).not.toContain('只在本地显示的原句')
    expect(calls.slice(1).join('')).not.toContain(intents.plain.rule)
  })

  it('不同稿件的采纳与反例共存，不重复注入，被排除的本篇不继承', async () => {
    const { db, current, choice, create, calls, gen } = prepare([draft, draft])
    db.workflow.savePreference(current, choice)
    const other = create()
    db.workflow.savePreference(other.current, other.choice)
    const last = create()
    const rows = db.workflow.savePreference(last.current, { ...last.choice, scope: 'ignore', stage: 'revise' })
    expect(rows).toHaveLength(3)
    expect(applicablePreferences(rows, 'write', 'opinion')).toHaveLength(1)
    expect(preferenceText(applicablePreferences(rows, 'revise', 'opinion', last.current.id))).toBe('')
    for (const item of [current, last.current])
      await gen.revise({ ...base, articleId: item.id, alignFramework: false, instruction: '改开头', revisionMode: 'new-candidates' })
    expect(calls[0].split(intents.plain.rule)).toHaveLength(2)
    expect(calls[1]).not.toContain(intents.plain.rule)
  })

  it('只对本篇的选择不影响其他稿件，重选替换原选择，来源删除后清理', () => {
    const { db, current, choice, input } = prepare()
    db.workflow.savePreference(current, choice)
    const rows = db.workflow.savePreference(current, { ...choice, intent: 'direct', stage: 'revise', scope: 'article' })
    expect(rows).toHaveLength(1)
    expect(applicablePreferences(rows, 'revise', 'opinion', current.id)).toHaveLength(1)
    expect(applicablePreferences(rows, 'revise', 'opinion', 'other')).toHaveLength(0)
    db.removeArticle(current.id)
    expect(db.workflow.preferences(input.accountId)).toEqual([])
  })

  it('改数字、引文和个人经历禁止跨稿使用，版本过时、跨号或错位不能确认', () => {
    const { db, current, choice, create } = prepare()
    for (const sentence of ['试音 30 秒。', '原话是“别着急”。', '我曾去过那个地方。']) {
      const other = create(sentence)
      expect(() => db.workflow.savePreference(other.current, other.choice)).toThrow('不能作为账号偏好')
    }
    expect(() => db.workflow.savePreference(current, { ...choice, accountId: crypto.randomUUID() })).toThrow('账号')
    expect(() => db.workflow.savePreference(current, { ...choice, changeIndex: 1 })).toThrow('单行')
    expect(() => db.workflow.savePreference(current, { ...choice, genre: 'tutorial' })).toThrow('文体')
    db.saveArticle({ ...current, source: 'manual', rawMarkdown: draft })
    expect(() => db.workflow.savePreference(current, choice)).toThrow('版本')
  })

  it('停用后阻止旧请求重发，重新发起不再带入，跨账号无法启用', async () => {
    const { db, current, choice, calls, gen, input } = prepare([new Error('断开'), new Error('断开'), draft])
    const [item] = db.workflow.savePreference(current, choice)
    const data = { ...input, brief: { genre: 'opinion' as const } }
    const first = await gen.generate(data)
    expect(calls[0]).toContain(intents.plain.rule)
    db.workflow.togglePreference({ id: item.id, accountId: choice.accountId, enabled: false })
    expect(() => db.workflow.togglePreference({ id: item.id, accountId: crypto.randomUUID(), enabled: true })).toThrow('账号')
    const failed = await gen.retry(first.requestId!)
    expect(JSON.stringify(failed.failed)).toContain('表达偏好已停用')
    expect(calls).toHaveLength(2)
    await gen.generate(data)
    expect(calls[2]).not.toContain(intents.plain.rule)
  })
})
