import { useEffect, useState } from 'react'
import { dimensions, blockers, decisions, qualityScore, type QualityRecord } from '../../../shared/editorial-quality'
import type { Article } from '../../../shared/contracts'
import { errorMessage } from '../lib'
import { Select } from './Select'

export function QualityPanel({ article, dirty }: { article: Article; dirty: boolean }) {
  const [open, setOpen] = useState(false)
  return <details className="fact-check-panel quality-panel" onToggle={event => { if (event.currentTarget.open) setOpen(true) }}>
    <summary>人工质量评测 · V{article.versionCount}</summary>
    {open && <QualityForm article={article} dirty={dirty} />}
  </details>
}

function QualityForm({article, dirty}: {article: Article; dirty: boolean}) {
  const [history, setHistory] = useState<QualityRecord[]>([])
  const [ratings, setRatings] = useState<Partial<QualityRecord['ratings']>>({})
  const [critical, setCritical] = useState<QualityRecord['critical']>([])
  const [decision, setDecision] = useState<QualityRecord['decision']>()
  const [minutes, setMinutes] = useState('')
  const [note, setNote] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  useEffect(() => {
    let alive = true
    window.moliu.articles.quality(article.id).then(rows => {
      if (!alive) return
      setHistory(rows)
      const prior = rows.find(item => item.versionId === article.currentVersionId)
      if (prior) {
        setRatings(prior.ratings)
        setCritical(prior.critical)
        setDecision(prior.decision)
        setMinutes(prior.minutes === undefined ? '' : String(prior.minutes))
        setNote(prior.note)
      }
      setBusy(false)
    }).catch(reason => { if (alive) setError(errorMessage(reason)) })
    return () => { alive = false }
  }, [article.id, article.currentVersionId])
  const complete = dimensions.every(([key]) => ratings[key] !== undefined)
  const score = complete ? qualityScore(ratings as QualityRecord['ratings']) : undefined
  const earlier = history.find(item => item.versionId !== article.currentVersionId)
  const delta = earlier && score !== undefined ? score - qualityScore(earlier.ratings) : undefined
  const conflict = critical.length > 0 && decision === '可直接采用'
  async function submit() {
    if (dirty || !decision || busy || !complete || conflict) return
    setBusy(true)
    setError('')
    try {
      const items = await window.moliu.articles.rate({ articleId: article.id, versionId: article.currentVersionId,
        ratings: ratings as QualityRecord['ratings'], critical, decision, minutes: minutes ? Number(minutes) : undefined, note })
      setHistory(items)
      setMessage('已记录本版人工评测')
    } catch (reason) { setError(errorMessage(reason)) }
    finally { setBusy(false) }
  }
  return <div className="plan-body" onChange={() => setMessage('')}>
    <p className="micro-copy">每项 0–5 分。0 缺失，3 基本可用，5 有充分依据且无需修改。按权重折算成百分制，仅保存在本地。</p>
    {dimensions.map(([key, label, weight, hint]) => <div key={key}>
      <strong>{label} · {weight} 分</strong><p className="micro-copy">{hint}</p>
      <div className="quality-scale" role="group" aria-label={label}>
        {[0, 1, 2, 3, 4, 5].map(value => <button key={value} type="button" className="button compact ghost"
          disabled={busy} aria-pressed={ratings[key] === value} onClick={() => { setRatings({...ratings, [key]: value}); setMessage('') }}>{value}</button>)}
      </div>
    </div>)}
    <strong>{score === undefined ? '待评完七项' : score + ' / 100 分'}{delta !== undefined && ' · 较上次 ' + (delta > 0 ? '+' : '') + delta}</strong>
    {blockers.map(label => <label className="check-line" key={label}>
      <input type="checkbox" checked={critical.includes(label)} disabled={busy} onChange={event =>
        setCritical(event.target.checked ? [...critical, label] : critical.filter(item => item !== label))} /> {label}
    </label>)}
    <Select ariaLabel="采纳决定" placeholder="选择采纳决定" value={decision ?? ''} disabled={busy}
      options={decisions.map(value => ({value, label:value}))} onChange={value => { setDecision(value as QualityRecord['decision']); setMessage('') }} />
    <label className="field"><span>净编辑分钟 · 可选</span><input type="number" min="0" max="100000" disabled={busy}
      value={minutes} onChange={event => setMinutes(event.target.value)} /></label>
    <label className="field"><span>原文证据与判断理由</span><textarea value={note} disabled={busy} maxLength={2000} rows={2}
      onChange={event => setNote(event.target.value)} /></label>
    {(critical.length > 0 || dirty) && <p className="inline-alert">{dirty ? '请先保存改动后再评价新版本。' : '存在重大问题，本版不能评为可直接采用。'}</p>}
    <button type="button" className="button secondary" disabled={busy || dirty || !complete || !decision || conflict}
      onClick={() => void submit()}>保存本版评分</button>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    {history.length > 0 && <details><summary>历史评分 · {history.length} 版</summary>
      {history.map(row => <div key={row.versionId} className="plan-suggestions">
        <strong>V{article.versions.find(version => version.id === row.versionId)?.versionNumber} · {qualityScore(row.ratings)} 分 · {row.decision}</strong>
        <p>{dimensions.map(([id,label]) => label + ' ' + row.ratings[id]).join('、')}</p>
        <p>{row.critical.join('、')} {row.minutes !== undefined && row.minutes + ' 分钟'} {row.note}</p>
      </div>)}
    </details>}
  </div>
}
