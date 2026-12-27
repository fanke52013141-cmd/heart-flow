import { useState } from 'react'
import type { AuthorBrief, Material } from '../../../shared/contracts'
import { planFields, planIssues, purposes, type EditorialPlan, type Purposes, type PlanRequest } from '../../../shared/editorial-quality'
import { useEditorialDraft } from '../hooks/useEditorialDraft'
import { errorMessage } from '../lib'
import { Select } from './Select'

export function usePlan(scope: string, topic: string, materials: Material[], ids: Set<string>,
  model: { providerId: string; modelId: string } | null | undefined, brief?: AuthorBrief,
  inherit?: { plan?: EditorialPlan; purposes?: Purposes }) {
  const draft = useEditorialDraft('plan:' + scope, {
    subject: topic.trim(),
    known: inherit?.plan?.known ?? '', gain: inherit?.plan?.gain ?? '', claim: inherit?.plan?.claim ?? '',
    proof: inherit?.plan?.proof ?? '', counter: inherit?.plan?.counter ?? '', limit: inherit?.plan?.limit ?? '',
    tags: Object.entries(inherit?.purposes ?? {}).map(([id, label]) => id + ':' + label)
  })
  const tags: Purposes = {}
  for (const raw of draft.value.tags) {
    const [id, tag] = raw.split(':')
    const label = purposes.find(item => item === tag)
    if (ids.has(id) && label) tags[id] = label
  }
  const plan: EditorialPlan = {}
  for (const [key] of planFields) if (draft.value[key].trim()) plan[key] = draft.value[key].trim()
  const count = Object.keys(plan).length
  const changed = draft.stored && !!draft.value.subject && draft.value.subject !== topic.trim() && (count > 0 || draft.value.tags.length > 0)
  const fields = changed ? { plan: undefined, purposes: undefined } : { plan: count ? plan : undefined, purposes: Object.keys(tags).length ? tags : undefined }
  const request: PlanRequest = {
    topic, genre: brief?.genre, question: brief?.question, reader: brief?.reader, stance: brief?.stance,
    providerId: model?.providerId ?? '', model: model?.modelId ?? '', materialIds: [...ids], purposes: fields.purposes
  }
  const form = <details className="editorial-input-summary content-plan">
    <summary>内容价值与论证 · {changed ? '主题有改动，暂未带入' : count ? count + ' / 6 项' : '选填'}{ids.size > 0 && ' · 素材用途 ' + Object.keys(tags).length + ' / ' + ids.size}</summary>
    {changed && <div className="plan-body">
      <p role="alert">主题或提纲已变动，之前的论证和用途不会发送。核对下方内容后再选择是否沿用。</p>
      <button type="button" className="button secondary compact" onClick={() => draft.patch({ subject: topic.trim() })}>沿用到当前主题</button>
      <button type="button" className="button secondary compact" onClick={() => draft.clear()}>放弃暂存</button>
    </div>}
    <fieldset disabled={changed} className="plan-body" style={{ border: 0, minWidth: 0, margin: 0 }}>
      {ids.size > 0 && <><strong>本次素材用途</strong>
        {materials.filter(item => ids.has(item.id)).map(item => <div className="purpose-row" key={item.id}>
          <span>{item.title}</span><Select value={tags[item.id] ?? ''} ariaLabel={item.title + '的素材用途'}
            options={[{ value: '', label: '未指定' }, ...purposes.map(value => ({ value, label: value }))]}
            onChange={value => {
              const next = draft.value.tags.filter(raw => !raw.startsWith(item.id + ':'))
              if (value) next.push(item.id + ':' + value)
              draft.patch({ tags: next })
            }} />
        </div>)}
        <p className="micro-copy">空间不足时优先勘误、依据和反例。标注用途不会将素材认定为事实。</p>
      </>}
      <PlanSuggestion key={scope} request={request} plan={plan} apply={values => draft.patch(values)} />
      <div className="article-brief-fields">
        {planFields.map(([key, label, placeholder]) => <label className="field" key={key}>
          <span>{label}</span><textarea rows={2} maxLength={600} placeholder={placeholder} value={draft.value[key]}
            onChange={e => draft.patch({ [key]: e.target.value })} />
        </label>)}
      </div>
      <p className="micro-copy">本地检查 · {planIssues(plan, ids.size).join('。') || '六项内容已填写，请人工核对证据能否支持主张。'}</p>
    </fieldset>
  </details>
  return { fields, form, clear: () => draft.clear(true) }
}

function PlanSuggestion({ request, plan, apply }: { request: PlanRequest; plan: EditorialPlan; apply(input: EditorialPlan): void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [suggestion, setSuggestion] = useState<{ source: string; result: EditorialPlan }>()
  const source = JSON.stringify(request)
  async function analyse() {
    setBusy(true)
    setError('')
    setSuggestion(undefined)
    try {
      const result = await window.moliu.articles.analysePlan(request)
      setSuggestion({ source, result })
    } catch (reason) { setError(errorMessage(reason)) }
    finally { setBusy(false) }
  }
  const ready = request.model && request.topic.trim()
  return <>
    <div><button className="button secondary compact" type="button" disabled={busy || !ready}
      onClick={() => void analyse()}>{busy ? '分析中…' : '分析价值与论证'}</button></div>
    <p className="micro-copy">{!ready && '请先选择模型并填写主题或提纲。'}手填免费。分析会把当前主题或框架、读者要求及所选素材片段发给所选模型，额外调用一次。建议经选择后才采用。</p>
    {error && <p role="alert" className="inline-alert">{error}</p>}
    {suggestion && (suggestion.source !== source ? <p role="alert">分析输入已变化，旧建议不再适用。</p> :
      <div className="plan-suggestions">
        {planFields.map(([key, label]) => <p key={key}><strong>{label}</strong>　{suggestion.result[key]}
          <button type="button" className="text-button" onClick={() => apply({ [key]: suggestion.result[key] })}>{plan[key] ? '替换此项' : '填入此项'}</button></p>)}
        <button type="button" className="button secondary compact" onClick={() => {
          apply({ ...suggestion.result, ...plan })
          setSuggestion(undefined)
        }}>只填入空白项</button>
      </div>)}
  </>
}
