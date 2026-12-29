import { useEffect, useState } from 'react'
import type { AccountProfile } from '../../../shared/contracts'
import { ACCOUNT_CONTEXT_LIMITS } from '../../../shared/domain'

export function AccountContext({ id, stage }: { id: string; stage: keyof typeof ACCOUNT_CONTEXT_LIMITS }) {
  const [profile, setProfile] = useState<AccountProfile | null>(null)
  useEffect(() => {
    let active = true
    window.moliu.accounts.get(id).then(value => {
      if (active) setProfile(value)
    }).catch(() => { if (active) setProfile(null) })
    return () => { active = false }
  }, [id])
  if (!profile || profile.id !== id) return null
  const { memoryLimit: memories, sampleCharBudget: sampleChars } = ACCOUNT_CONTEXT_LIMITS[stage]
  const samples = profile.styleSamples.some(item => item.enabled && item.excerpt.trim())
  return <details className="micro-copy" style={{ gridColumn: '1 / -1', overflowWrap: 'anywhere' }}>
    <summary>核对定位 · {profile.name}
      {profile.redlines.length > 0 && <> · {profile.redlines.length} 条红线</>}
      {profile.memories.length > 0 && <> · {Math.min(memories, profile.memories.length)} 条经验</>}
      {samples && sampleChars > 0 && <> · 样文最多 {sampleChars} 字</>}
    </summary>
    {profile.fields.filter(field => field.value.trim()).map(field => <p key={field.id}>{field.name}：{field.value}</p>)}
    {profile.redlines.map(item => <p key={item.id}>{item.kind === 'do' ? '必须' : item.kind === 'dont' ? '禁止' : '合规'}：{item.content}</p>)}
    {profile.memories.slice(0, memories).map(item => <p key={item.id}>复盘：{item.insight}</p>)}
  </details>
}
