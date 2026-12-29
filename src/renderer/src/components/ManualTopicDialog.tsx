import { useEffect, useState } from 'react'
import { LoaderCircle, Plus, UserRound, X } from 'lucide-react'
import type { Topic, TopicSchemaField } from '../../../shared/contracts'
import { errorMessage } from '../lib'
import { topicInputError, topicTitleField } from '../../../shared/topic-composer'
import { ModalBase } from './ModalBase'
import { orderTopicDialogFields } from '../topic-dialog-fields'
import type { ToastState } from './Toast'

const FALLBACK_FIELDS = ['选题主题', '核心观点', '读者价值']

interface ManualTopicDialogProps {
  open: boolean
  schema: TopicSchemaField[]
  accounts: { id: string; name: string }[]
  relatedHotIds: string[]
  initialTitle: string
  onClose(): void
  onSaved(topic: Topic): void
  showToast(toast: ToastState): void
}

/** 不依赖模型的手动选题：按当前字段模板生成空白表单。 */
export function ManualTopicDialog({ open, schema, accounts, relatedHotIds, initialTitle, onClose, onSaved, showToast }: ManualTopicDialogProps): React.JSX.Element {
  const names = orderTopicDialogFields(schema.length ? [...schema].sort((a, b) => a.sortOrder - b.sortOrder).map((field) => field.name) : FALLBACK_FIELDS)
  const titleField = topicTitleField(schema)
  const required = new Set([titleField, ...schema.filter(field => field.required).map(field => field.name)])
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setValues({ [titleField]: initialTitle })
    setBusy(false)
    setError('')
  }, [open, initialTitle, titleField])

  async function save(): Promise<void> {
    const fields = Object.fromEntries(names.map((name) => [name, (values[name] ?? '').trim()]))
    const title = fields[titleField]
    const missing = names.filter(name => required.has(name) && !fields[name])
    if (missing.length) {
      setError('请填写' + missing.join('、'))
      document.getElementsByName('manualTopic-' + missing[0])[0]?.focus()
      return
    }
    const inputError = topicInputError([title], relatedHotIds.length, accounts.length)
    if (inputError) { setError(inputError); return }
    setBusy(true); setError('')
    try {
      const topic = await window.moliu.topics.save({
        seedKeyword: title,
        accountIds: accounts.map(({ id }) => id),
        relatedHotIds,
        status: 'draft',
        source: 'manual',
        fields
      })
      showToast({ type: 'success', message: '手动选题已创建' })
      onSaved(topic)
      onClose()
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ModalBase open={open} onClose={onClose} titleId="manual-topic-title" className="manual-topic-dialog manual-topic-create-dialog">
      <header>
        <div>
          <h2 id="manual-topic-title">手动新建选题</h2>
        </div>
        <button className="icon-button" aria-label="关闭手动新建选题" onClick={onClose}><X size={20} /></button>
      </header>
      <div className="manual-topic-body">
        <div className="manual-topic-context">
          <span>账号</span>
          {accounts.length ? accounts.map(({ id, name }) => <span className="manual-topic-account" key={id}><UserRound size={16} aria-hidden="true" />{name}</span>) : <span>通用创作</span>}
          {relatedHotIds.length > 0 && <span>关联 {relatedHotIds.length} 条热点</span>}
        </div>
        <div className="manual-topic-fields">
          {names.map((name, index) => (
            <label className={`field ${name === '目标读者' || name === '情绪基调' ? 'manual-topic-half' : ''}`} key={name}>
              <span>{name}{required.has(name) ? '' : '（可选）'}</span>
              <textarea
                name={`manualTopic-${name}`}
                aria-label={required.has(name) ? name : `${name}（可选）`}
                required={required.has(name)}
                data-autofocus={index === 0 ? true : undefined}
                autoComplete="off"
                rows={name === titleField ? 2 : 3}
                value={values[name] ?? ''}
                onChange={(event) => setValues((current) => ({ ...current, [name]: event.target.value }))}
                placeholder={name === titleField ? '例如：为什么创作者应该先写框架，再写正文？' : undefined}
              />
            </label>
          ))}
        </div>
        {error && <p className="inline-alert" role="alert">{error}</p>}
      </div>
      <footer>
        <span />
        <div>
          <button className="button secondary" onClick={onClose} disabled={busy}>取消</button>
          <button className="button primary" onClick={() => void save()} disabled={busy}>
            {busy ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />}创建选题
          </button>
        </div>
      </footer>
    </ModalBase>
  )
}
