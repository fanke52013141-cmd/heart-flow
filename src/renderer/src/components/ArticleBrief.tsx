import { planFields } from '../../../shared/editorial-quality'
import { genreGuides, genreOptions, isWritingGenre, recommendGenres } from '../../../shared/writing-genres'
import { Select } from './Select'
import { useEffect, useState } from 'react'
import type { Article, WritingSkill } from '../../../shared/contracts'
import { useEditorialDraft } from '../hooks/useEditorialDraft'
import { errorMessage } from '../lib'

const fields = [
  { key: 'reader', label: '目标读者', placeholder: '谁会在什么场景阅读', limit: 200 },
  { key: 'question', label: '核心问题', placeholder: '读完要能做什么决定', limit: 500 },
  { key: 'stance', label: '作者判断', placeholder: '希望保留的观点、适用条件和例外', limit: 1000 },
  { key: 'keep', label: '逐字保留', placeholder: '每行一句，改稿时检查原文是否还在', limit: 2000 }
] as const

export function useArticleBrief(scope: string, open: boolean, outline: string) {
  const draft = useEditorialDraft('article-brief:' + scope, {
    genre: '', specific: '', reader: '', question: '', stance: '', keep: '', custom: false, ids: [] as string[]
  })
  const { reader, question, stance, keep, custom, ids } = draft.value
  const genre = isWritingGenre(draft.value.genre) ? draft.value.genre : undefined
  const suggestions = recommendGenres(question, outline)
  const [catalog, setCatalog] = useState<Omit<WritingSkill, 'content'>[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    let alive = true
    setError('')
    setCatalog(undefined)
    void window.moliu.writingSkills.list().then(items => {
      if (alive) setCatalog(items.map(({ id, name, genre }) => ({ id, name, genre })))
    }).catch(reason => { if (alive) setError(errorMessage(reason)) })
    return () => { alive = false }
  }, [open])
  const general = catalog?.filter(item => !item.genre) ?? []
  const matching = catalog?.filter(item => item.genre && item.genre === genre) ?? []
  const excluded = catalog?.filter(item => item.genre && item.genre !== genre) ?? []
  const chosen = custom ? ids : general.map(skill => skill.id)
  const specific = draft.value.specific || (matching.length === 1 ? matching[0].id : '')
  const missing = catalog && chosen.some(id => !general.some(item => item.id === id))
  const missingSpecific = catalog && specific && specific !== 'none' && !matching.some(item => item.id === specific)
  const selected = specific && specific !== 'none' ? [...chosen, specific] : chosen
  const issue = error ? '未能加载写作规则，请重新打开新建草稿' : !catalog ? '正在读取写作规则，请稍候'
    : missing || missingSpecific ? '上次选择的规则已删除或更改文体，请重新选择'
    : matching.length > 1 && !specific ? '有多条专用规则，请选一条或仅用内置写法' : ''
  const count = fields.filter(field => draft.value[field.key].trim()).length
  const form = <details className="editorial-input-summary article-brief">
    <summary>本篇要求与写作 Skill · {count ? '已填 ' + count + ' 项' : '选填'}{genre ? ' · ' + genreGuides[genre].label : suggestions.length ? ' · 有文体建议' : ''}{catalog && ' · ' + selected.length + ' 条自定义规则'}{catalog && issue && ' · 请检查选择'}</summary>
    <div className="field"><span className="field-label">主文体</span>
      <Select ariaLabel="主文体" options={[{ value: '', label: '按原框架写作' }, ...genreOptions]} value={genre ?? ''}
        onChange={value => draft.patch({ genre: value, specific: '' })} />
    </div>
    {genre && <p className="micro-copy">{genreGuides[genre].goal}。{genreGuides[genre].preserve}</p>}
    {!genre && suggestions.length > 0 && <div className="micro-copy">
      {suggestions.length > 1 ? '可能有多个目标，请按读者最需要的结果选择。' : '建议文体'}
      {suggestions.map(item => <button type="button" className="text-button" key={item.genre}
        onClick={() => draft.patch({ genre: item.genre, specific: '' })}>{genreGuides[item.genre].label} · {item.reason}</button>)}
    </div>}
    <div className="article-brief-fields">
      {fields.map(({ key, label, limit, placeholder }) =>
        <label className="field" key={key}><span>{label}</span>
          <textarea name={'brief-' + key} autoComplete="off" rows={2} maxLength={limit} placeholder={placeholder}
            value={draft.value[key]} onChange={event => draft.patch({ [key]: event.target.value })} />
        </label>)}
    </div>
    <p className="micro-copy">要求随稿件版本保存，评审和改稿时继续使用。关闭框架对齐后仍保留这些要求。</p>
    {error && <p className="inline-alert" role="alert">读取规则失败，{error}</p>}
    {catalog && issue && <p className="inline-alert" role="alert">{issue}</p>}
    {catalog && (matching.length > 0 || missingSpecific) && <div className="field">
      <span className="field-label">文体专用规则 · 仅起稿和评审</span>
      <Select ariaLabel="文体专用规则" value={specific} placeholder="请选择一条规则"
        options={[{ value: 'none', label: '仅用内置写法' }, ...matching.map(item => ({ value: item.id, label: item.name }))]}
        onChange={value => draft.patch({ specific: value })} />
    </div>}
    {excluded.length > 0 && <p className="micro-copy">未启用其他文体的规则 · {excluded.map(item => item.name).join('、')}</p>}
    {catalog && (general.length || custom ? <>
      <p><strong>通用写作 Skill</strong>　{custom ? '本篇自选' : '沿用全部通用规则'}
        {custom && <button type="button" className="text-button" onClick={() => draft.patch({ custom: false, ids: [] })}>恢复全部</button>}
      </p>
      {general.map(item => <label key={item.id} className="check-line">
        <input type="checkbox" checked={chosen.includes(item.id)} onChange={event => {
          const next = new Set(chosen)
          if (event.target.checked) next.add(item.id)
          else next.delete(item.id)
          draft.patch({ custom: true, ids: general.filter(skill => next.has(skill.id)).map(skill => skill.id) })
        }} />{item.name}
      </label>)}
    </> : !catalog.length && <p className="micro-copy">还没有自定义规则，可从「写作 Agent」添加。</p>)}
  </details>
  return {
    form, issue, clear: () => draft.clear(true),
    input: { brief: { genre, reader, question, stance, keep }, writingSkillIds: selected }
  }
}

export function ArticleBriefSummary({ article }: { article: Article }) {
  const data = article.briefSummary
  if (!data && !article.manualOutline) return null
  const missing = data?.keep?.split(/\r?\n/).map(line => line.trim()).filter(line => line && !article.rawMarkdown.includes(line)) ?? []
  return <details className="fact-check-panel article-brief">
    <summary>本篇要求 · V{article.versionCount}{missing.length > 0 && ' · 缺少 ' + missing.length + ' 条保留内容'}</summary>
    {data?.genre && <p><strong>主文体</strong>　{genreGuides[data.genre]?.label}</p>}
    {data?.topic && <p><strong>选题</strong>　{data.topic}</p>}
    {fields.map(({ key, label }) => data?.[key] && <p key={key}><strong>{label}</strong>　{data[key]}</p>)}
    {missing.map((text, i) => <p className="inline-alert" key={i}>已保存正文未找到「{text}」</p>)}
    {planFields.map(([key, label]) => data?.plan?.[key] && <p key={key}><strong>{label}</strong>　{data.plan[key]}</p>)}
    {article.manualOutline && <p><strong>提纲</strong>　{article.manualOutline}</p>}
    <p className="micro-copy">{data ? '写作 Skill · ' + (data.skillNames.join('、') || '未使用自定义规则') : '旧稿未保存当时的写作规则。'}</p>
  </details>
}
