import { useEffect, useState } from 'react'
import type { Article } from '../../../shared/contracts'
import { intentNames, intents, preferenceChanges, preferenceIssue, type EditingPreference, type PreferenceInput } from '../../../shared/editing-preferences'
import { genreGuides } from '../../../shared/writing-genres'
import { diffLines, type DiffLine } from '../../../shared/text-diff'
import { errorMessage } from '../lib'
import { Select } from './Select'

const scopeLabels = { account: '记到账号', article: '仅本篇改稿', ignore: '本篇不用此偏好' }
const stageLabels = { write: '起稿', revise: '改稿和选区', both: '起稿和改稿' }

function usePreferences(accountId: string) {
  const [items, setItems] = useState<EditingPreference[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  useEffect(() => {
    let active = true
    window.moliu.accounts.preferences(accountId).then(rows => { if (active) setItems(rows) })
      .catch(reason => { if (active) setError(errorMessage(reason)) })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [accountId])
  async function save(request: () => Promise<EditingPreference[]>) {
    setBusy(true)
    setError('')
    try { setItems(await request()); return true }
    catch (reason) { setError(errorMessage(reason)); return false }
    finally { setBusy(false) }
  }
  return { items, error, busy, save }
}

export function PreferenceEditor({ article, fromId, rows, saved }: {
  article: Article; fromId: string; rows: DiffLine[]; saved: boolean
}) {
  const [index, setIndex] = useState(0)
  const issue = preferenceIssue(article, fromId)
  if (!article.accountId || article.currentVersionId === fromId) return null
  if (issue || !saved) return <p className="micro-copy">{issue || '先保存手动修改，再从版本对比记录偏好。'}</p>
  const changes = preferenceChanges(rows)
  const change = changes[index]
  if (!change) return <p className="micro-copy">没有可以对应的单行替换，未推测偏好。</p>
  return <details className="comparison-changes">
    <summary>以后也这样 · 从 {changes.length} 处改动中选择</summary>
    <div className="preference-body">
      {changes.length > 1 && <Select ariaLabel="选择改动" value={String(index)} onChange={value => setIndex(Number(value))}
        options={changes.map((item, i) => ({ value: String(i), label: (i + 1) + ' · ' + item.after.slice(0, 45) }))} />}
      <div className="preference-example"><p>原文　{change.before}</p><p>改后　{change.after}</p></div>
      <PreferenceForm key={index} article={article} accountId={article.accountId} fromId={fromId} changeIndex={index} change={change} />
    </div>
  </details>
}

function PreferenceForm({ article, accountId, fromId, changeIndex, change }: {
  article: Article; accountId: string; fromId: string; changeIndex: number; change: ReturnType<typeof preferenceChanges>[number]
}) {
  const genre = article.briefSummary?.genre
  const { items, busy, error, save } = usePreferences(accountId)
  const [intent, setIntent] = useState(change.intent)
  const [scope, setScope] = useState<PreferenceInput['scope']>('article')
  const [stage, setStage] = useState<PreferenceInput['stage']>('both')
  const [limit, setLimit] = useState(Boolean(genre))
  const [message, setMessage] = useState('')
  const prior = items.find(item => item.fromId === fromId && item.versionId === article.currentVersionId && item.changeIndex === changeIndex)
  useEffect(() => {
    if (!prior) return
    setIntent(prior.intent)
    setScope(prior.scope)
    setStage(prior.stage)
    setLimit(prior.scope === 'account' ? Boolean(prior.genre) : Boolean(genre))
  }, [prior, genre])
  const count = (type: PreferenceInput['scope']) => new Set(items.filter(item => item.enabled && item.intent === intent && item.scope === type).map(item => item.articleId)).size
  async function record() {
    setMessage('')
    const success = await save(() => window.moliu.accounts.savePreference({
      articleId: article.id, accountId, fromId, versionId: article.currentVersionId, changeIndex, intent, scope,
      stage: scope === 'account' ? stage : 'revise', genre: scope === 'account' && limit ? genre : undefined
    }))
    if (success) setMessage('已记录 · ' + scopeLabels[scope] + '。可在账号记忆中停用。')
  }
  return <>
    <p className="micro-copy">只保存下方的表达偏好和版本关联。事实修正、引文和个人经历请保留在原稿中，无需记录。</p>
    {change.sensitive && <p className="inline-alert">改动可能涉及数字、引文或经历，已关闭跨稿使用。</p>}
    {prior && <p>此处已记录「{intents[prior.intent].label}」· {scopeLabels[prior.scope]}{!prior.enabled && ' · 已停用'}。再次确认将替换该条选择。</p>}
    <div className="preference-fields">
      <div className="field"><span>可能的意图</span><Select ariaLabel="可能的意图" value={intent} onChange={value => { setIntent(value as typeof intent); setMessage('') }}
        options={intentNames.map(value => ({ value, label: intents[value].label }))} /></div>
      <div className="field"><span>适用范围</span><Select ariaLabel="适用范围" value={scope} onChange={value => { setScope(value as typeof scope); setMessage('') }}
        options={Object.entries(scopeLabels).filter(([value]) => value !== 'account' || !change.sensitive).map(([value, label]) => ({ value, label }))} /></div>
      {scope === 'account' && <div className="field"><span>使用阶段</span><Select ariaLabel="使用阶段" value={stage}
        options={Object.entries(stageLabels).map(([value, label]) => ({ value, label }))} onChange={value => setStage(value as typeof stage)} /></div>}
    </div>
    {scope === 'account' && (genre
      ? <label><input type="checkbox" checked={limit} onChange={event => setLimit(event.target.checked)} /> 仅用于{genreGuides[genre].label}</label>
      : <p className="micro-copy">此稿未选文体，记到账号后适用于所有文体。</p>)}
    <p>{scope === 'ignore' ? '本篇改稿时排除这条偏好。' : '发送给模型的表达要求'}　{intents[intent].rule}</p>
    <p className="micro-copy">当前账号下，{count('account')} 篇选择长期使用，{count('article')} 篇仅本篇使用，{count('ignore')} 篇明确排除。</p>
    {error && <p role="alert" className="inline-alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    <div><button className="button secondary compact" disabled={busy} onClick={() => void record()}>{scope === 'account' ? '确认记到账号' : '确认本篇选择'}</button></div>
  </>
}

function PreferenceSource({ item }: { item: EditingPreference }) {
  const [text, setText] = useState('')
  async function read() {
    try {
      const article = await window.moliu.articles.get(item.articleId)
      const from = article?.versions.find(v => v.id === item.fromId)
      const to = article?.versions.find(v => v.id === item.versionId)
      if (!from || !to || article?.accountId !== item.accountId) throw new Error('原稿已变化，请刷新')
      const change = preferenceChanges(diffLines(from.rawMarkdown, to.rawMarkdown))[item.changeIndex]
      setText(change ? '原文　' + change.before + '\n改后　' + change.after : '无法定位原改动')
    } catch (reason) { setText(errorMessage(reason)) }
  }
  return <details onToggle={event => { if (event.currentTarget.open && !text) void read() }}>
    <summary>查看来源 · 第 {item.fromNumber} 版 → 第 {item.versionNumber} 版</summary>
    <p className="preference-example">{text}</p>
  </details>
}

export function PreferenceManager({ accountId }: { accountId: string }) {
  const { items, error, busy, save } = usePreferences(accountId)
  return <div className="preference-body">
    <h3>从改稿确认的表达偏好</h3>
    <p className="micro-copy">在文章的版本历史中，选择旧版「对比 → 以后也这样」。同一意图只发送一次，本篇排除优先。删除来源文章会移除对应记录。</p>
    {error && <p className="inline-alert" role="alert">{error}</p>}
    {intentNames.map(intent => {
      const group = items.filter(row => row.enabled && row.intent === intent)
      const articles = new Set(group.map(row => row.articleId))
      if (articles.size < 2) return null
      const rejected = new Set(group.filter(row => row.scope === 'ignore').map(row => row.articleId)).size
      return <p key={intent} className="micro-copy">{intents[intent].label} · 共 {articles.size} 篇记录，{rejected} 篇明确排除。
        {rejected ? '存在反例，请先核对文体及适用范围。' : '有重复选择，可从原文对比确认长期使用。'}不会自动升级为通用规则。</p>
    })}
    {items.map(item => <div className="preference-row" key={item.id}>
      <div><strong>{intents[item.intent].label}</strong> · {scopeLabels[item.scope]} · {item.genre ? genreGuides[item.genre].label : item.scope === 'account' ? '全部文体' : '本篇'} · {stageLabels[item.stage]}{!item.enabled && ' · 已停用'}
        <p className="micro-copy">{intents[item.intent].rule}</p>
        <PreferenceSource item={item} />
      </div>
      <button className="button ghost compact" disabled={busy} onClick={() => void save(() => window.moliu.accounts.togglePreference({
        accountId, id: item.id, enabled: !item.enabled
      }))}>{item.enabled ? '停用' : '重新启用'}</button>
    </div>)}
  </div>
}
