import { genreOptions, isWritingGenre } from '../../../shared/writing-genres'
import { Select } from './Select'
import { useEffect, useState } from 'react'
import type { WritingSkill } from '../../../shared/contracts'
import { errorMessage } from '../lib'
import type { ToastState } from './Toast'
import { useConfirm } from './useConfirm'

const scopes = [{ value: '', label: '通用规则' }, ...genreOptions]

export function WritingSkills({ showToast }: { showToast(toast: ToastState): void }): React.JSX.Element {
  const { confirm, ConfirmPortal } = useConfirm()
  const [skills, setSkills] = useState<WritingSkill[]>([])
  const [followup, setFollowup] = useState('')
  const [genre, setGenre] = useState('')
  const [name, setName] = useState('')
  const [content, setContent] = useState('')
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    void window.moliu.writingSkills.list().then(items => {
      if (active) { setSkills(items); setReady(true) }
    }).catch(error => {
      if (active) showToast({ type: 'error', message: errorMessage(error) })
    })
    return () => { active = false }
  }, [showToast])

  async function update(operation: () => Promise<WritingSkill[]>): Promise<void> {
    setBusy(true)
    try {
      setSkills(await operation())
    } catch (error) {
      showToast({ type: 'error', message: errorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  return <section className="panel" aria-labelledby="writing-skills-title">
    <h3 id="writing-skills-title">写作 Skill</h3>
    <p className="micro-copy">旧规则默认通用。指定文体后，只在对应文体的起稿和评审中使用，每篇最多选一条专用规则。更改适用范围只影响新稿。</p>
    <div className="version-list">
      {skills.map(skill => <div key={skill.id}><div className="prompt-history-row">
        <strong>{skill.name}</strong>
        <Select ariaLabel={skill.name + '的适用文体'} options={scopes} value={skill.genre ?? ''} disabled={busy}
          onChange={value => void update(() => window.moliu.writingSkills.setGenre({ id: skill.id, genre: isWritingGenre(value) ? value : undefined }))} />
        <button type="button" className="button ghost compact danger-text" disabled={busy} onClick={() => void (async () => {
          if (await confirm({ title: '删除写作 Skill', message: skill.name, danger: true, confirmLabel: '删除' })) {
            await update(() => window.moliu.writingSkills.remove(skill.id))
          }
        })()}>删除</button>
      </div>
      <details><summary>后续阶段简版 · {skill.followup ? skill.followup.length + ' 字符' : '沿用全文'}</summary>
        <label className="field"><span>起稿仍使用全文。评审及适用的改稿阶段改用此处内容，请保留必要约束。清空可恢复全文。</span>
          <textarea key={skill.followup} defaultValue={skill.followup ?? ''} maxLength={600} rows={3} disabled={busy}
            aria-label={skill.name + '的简版'} id={'followup-' + skill.id} />
        </label>
        <button type="button" className="button secondary compact" disabled={busy} onClick={() => {
          const text = (document.getElementById('followup-' + skill.id) as HTMLTextAreaElement).value
          void update(() => window.moliu.writingSkills.setGenre({ id: skill.id, genre: skill.genre, followup: text }))
        }}>保存简版</button>
      </details></div>)}
      <label className="field"><span>Skill 名称</span>
        <input value={name} maxLength={100} disabled={!ready || busy} onChange={event => setName(event.target.value)} />
      </label>
      <div className="field"><span className="field-label">适用文体</span>
        <Select ariaLabel="新规则适用文体" options={scopes} value={genre} onChange={setGenre} disabled={!ready || busy} />
      </div>
      <label className="field"><span>导入 Markdown</span>
        <input type="file" accept=".md,.markdown,.txt" disabled={!ready || busy} onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (!file) return
          setBusy(true)
          void (async () => {
            try {
              if (file.size > 64_000) throw new Error('Skill 正文最多 16,000 字符')
              const body = await file.text()
              if (body.trim().length > 16_000) throw new Error('Skill 正文最多 16,000 字符')
              setContent(body.trim())
              setName(file.name.replace(/\.[^.]+$/, '').slice(0, 100))
            } catch (error) {
              showToast({ type: 'error', message: errorMessage(error) })
            } finally {
              setBusy(false)
            }
          })()
        }} />
      </label>
      <label className="field"><span>Skill 正文</span>
        <textarea rows={5} value={content} maxLength={16_000} disabled={!ready || busy} onChange={event => setContent(event.target.value)} />
      </label>
      <label className="field"><span>后续阶段简版 · 选填，留空沿用全文</span>
        <textarea rows={2} value={followup} maxLength={600} disabled={busy} onChange={event => setFollowup(event.target.value)} />
      </label>
      <div><button type="button" className="button secondary" disabled={!ready || busy || !name.trim() || !content.trim()} onClick={() => void update(async () => {
        const result = await window.moliu.writingSkills.add({ name, content, followup, genre: isWritingGenre(genre) ? genre : undefined })
        setFollowup('')
        setGenre('')
        setName('')
        setContent('')
        return result
      })}>添加 Skill</button></div>
    </div>
    {ConfirmPortal}
  </section>
}
