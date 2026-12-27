import { useState } from 'react'
import type { HotSource } from '../../../shared/contracts'

const platformIcons = import.meta.glob<string>('../assets/hotspot-platforms/*.{ico,png}', { eager: true, query: '?url', import: 'default' })
const sharedPlatformIcons: Record<string, string> = {
  'zhihu-daily': 'zhihu',
  'douban-movie': 'douban-group',
  'ithome-xijiayi': 'ithome'
}

export function SourcePlatformIcon({ source, fallbackLogo }: { source: Pick<HotSource, 'id' | 'displayName' | 'logo'>; fallbackLogo?: string }): React.JSX.Element {
  const id = sharedPlatformIcons[source.id] ?? source.id
  const base = '../assets/hotspot-platforms/' + id
  const [failed, setFailed] = useState<string[]>([])
  const icon = [platformIcons[base + '.ico'], platformIcons[base + '.png'], source.logo, fallbackLogo]
    .find(candidate => candidate && !failed.includes(candidate))
  if (icon) return <img alt="" src={icon} draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(current => [...current, icon])} />
  return <span className="source-monogram" aria-hidden="true">{Array.from(source.displayName.trim())[0] ?? '·'}</span>
}
