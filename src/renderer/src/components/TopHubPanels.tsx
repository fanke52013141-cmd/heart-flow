import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ListPlus, RefreshCw, Search, X } from 'lucide-react'
import { TOPHUB_CATEGORIES, type TopHubBoard, type TopHubState } from '../../../shared/tophub'
import type { HotSource } from '../../../shared/contracts'
import { errorMessage } from '../lib'
import { ModalBase } from './ModalBase'
import { SourcePlatformIcon } from './SourcePlatformIcon'

interface CatalogProps {
  managed: HotSource[]
  onAdded(source: HotSource): void
  onClose(): void
}

const CATEGORY_IDS = new Set<number>(TOPHUB_CATEGORIES.map(group => group.id))
const boardGroup = (board: TopHubBoard): number =>
  board.categoryId !== undefined && CATEGORY_IDS.has(board.categoryId) ? board.categoryId : 0
const boardLabel = (board: TopHubBoard): string => [board.name, board.display].filter(Boolean).join(' · ')

function siteIcon(domain?: string): string | undefined {
  const host = domain?.trim().toLowerCase()
  if (host && /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(host) && !/\.(?:local|localhost|internal|test|example|invalid)$/.test(host)) {
    return 'https://' + host + '/favicon.ico'
  }
  return undefined
}

export function TopHubCatalog({ managed, onAdded, onClose }: CatalogProps): React.JSX.Element {
  const [state, setState] = useState<TopHubState>()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<number | 'all'>('all')
  const [busy, setBusy] = useState(true)
  const [adding, setAdding] = useState(false)
  const [selected, setSelected] = useState<TopHubBoard>()
  const [lastAdded, setLastAdded] = useState('')
  const [syncError, setSyncError] = useState('')
  const [actionError, setActionError] = useState('')
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [editKey, setEditKey] = useState(false)
  const [request, setRequest] = useState({ restart: false })
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let closed = false
    async function loadDirectory() {
      setBusy(true)
      setSyncError('')
      try {
        const local = await window.moliu.topHub.state()
        if (closed) return
        setState(local)
        if (!local.configured) return
        let directory = local.directory
        let restart = request.restart
        while (!closed && (restart || directory.nextPage !== null)) {
          directory = await window.moliu.topHub.syncPage(restart)
          restart = false
          if (!closed) setState({ ...local, directory })
        }
      } catch (reason) {
        if (!closed) setSyncError(errorMessage(reason))
      } finally {
        if (!closed) setBusy(false)
      }
    }
    void loadDirectory()
    return () => { closed = true }
  }, [request])

  useEffect(() => { listRef.current?.scrollTo(0, 0) }, [category, query])

  const directory = state?.directory
  const managedIds = new Set(managed.map(source => source.id))
  const counts = useMemo(() => {
    const totals = new Map<number, number>()
    for (const board of directory?.boards ?? []) {
      const group = boardGroup(board)
      totals.set(group, (totals.get(group) ?? 0) + 1)
    }
    return totals
  }, [directory])
  const categories = [
    { id: 'all' as const, name: '全部榜单', count: directory?.boards.length ?? 0 },
    ...TOPHUB_CATEGORIES.map(group => ({ ...group, count: counts.get(group.id) ?? 0 }))
  ]
  const activeCategory = categories.find(group => group.id === category) ?? categories[0]
  const keyword = query.trim().toLocaleLowerCase()
  const filtered = useMemo(() => (directory?.boards ?? []).filter(board =>
    (category === 'all' || boardGroup(board) === category) &&
    [board.name, board.display, board.domain].some(value => value?.toLocaleLowerCase().includes(keyword))
  ), [directory, category, keyword])
  const rows = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => listRef.current,
    getItemKey: index => filtered[index].hashid,
    estimateSize: () => 57,
    overscan: 6
  })

  async function saveKey() {
    setSaving(true)
    setActionError('')
    try {
      await window.moliu.topHub.saveKey(key.trim())
      setKey('')
      setEditKey(false)
      setRequest({ restart: false })
    } catch (reason) {
      setActionError(errorMessage(reason))
    } finally {
      setSaving(false)
    }
  }

  async function addBoard() {
    if (!selected || adding || managedIds.has('tophub-' + selected.hashid)) return
    setAdding(true)
    setActionError('')
    try {
      const source = await window.moliu.topHub.add(selected.hashid)
      onAdded(source)
      setSelected(undefined)
      setLastAdded(source.displayName)
    } catch (reason) {
      setActionError(errorMessage(reason))
    } finally {
      setAdding(false)
    }
  }

  return <ModalBase open onClose={onClose} titleId="tophub-catalog-title" className="tophub-picker-dialog" bare scrollBody>
    <header>
      <div className="tophub-picker-heading">
        <span className="tophub-picker-mark"><ListPlus size={21} aria-hidden="true" /></span>
        <div>
          <h2 id="tophub-catalog-title">从 TopHub 添加</h2>
        </div>
      </div>
      <div className="tophub-picker-header-actions">
        <button type="button" className="icon-button" aria-label="更新目录" title="更新目录"
          disabled={busy || saving || (!state?.configured && !syncError)}
          onClick={() => setRequest({ restart: directory?.nextPage === null })}>
          <RefreshCw size={17} aria-hidden="true" className={busy ? 'spin' : ''} />
        </button>
        <button type="button" className="icon-button" aria-label="关闭 TopHub 榜单" onClick={onClose}><X size={19} aria-hidden="true" /></button>
      </div>
    </header>
    <div className="tophub-picker">
      <nav className="tophub-categories" aria-label="TopHub 榜单分类">
        <label className="search-field">
          <Search size={15} aria-hidden="true" />
          <input type="search" aria-label="搜索 TopHub 榜单" placeholder="搜索榜单或平台" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <h3>分类</h3>
        {categories.map(group => <button key={group.id} type="button"
          aria-pressed={activeCategory.id === group.id}
          onClick={() => setCategory(group.id)}>
          <span>{group.name}</span>{directory && (group.count > 0 || directory.nextPage === null) && <span>{group.count}</span>}
        </button>)}
      </nav>
      <div className="tophub-picker-main">
        {(state?.configured === false || editKey) && <form className="tophub-picker-setup" onSubmit={event => { event.preventDefault(); if (key.trim() && !saving) void saveKey() }}>
          <label className="field">
            <span>TopHub Access Key</span>
            <input type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} />
          </label>
          <button type="submit" className="button secondary compact" disabled={saving || !key.trim()}>保存并加载</button>
          <p>榜单目录免费。TopHub 要求首次使用时配置密钥。</p>
        </form>}
        <div className="tophub-results-heading">
          <h3>{activeCategory.name}</h3>
          <span role="status">{busy ? '正在加载目录…' : directory?.nextPage === null ? filtered.length + ' 个榜单' : directory?.boards.length ? '已加载 ' + directory.boards.length + ' 个榜单' : ''}</span>
        </div>
        {syncError && <div className="tophub-picker-error" role="alert">
          <span>{syncError}</span>
          {state?.configured && !editKey && <button type="button" className="button ghost compact" onClick={() => setEditKey(true)}>更换密钥</button>}
        </div>}
        <div className="tophub-picker-list" ref={listRef}>
          <div role="group" aria-label="选择榜单" className="tophub-virtual-rows" style={{ height: rows.getTotalSize() }}>
            {rows.getVirtualItems().map(row => {
              const board = filtered[row.index]
              const exists = managedIds.has('tophub-' + board.hashid)
              return <button type="button" className="tophub-picker-board" key={row.key}
                style={{ top: row.start }}
                disabled={exists || adding} aria-pressed={selected?.hashid === board.hashid}
                onClick={() => { setSelected(board); setLastAdded(''); setActionError('') }}>
                <span className="tophub-board-icon"><SourcePlatformIcon source={{ id: 'tophub-' + board.hashid, displayName: board.name, logo: board.logo }} fallbackLogo={siteIcon(board.domain)} /></span>
                <span className="tophub-board-label"><strong>{boardLabel(board)}</strong>{board.domain && <small>{board.domain}</small>}</span>
                {exists ? <span className="tophub-board-added">已添加</span> : <span className="tophub-board-indicator" aria-hidden="true" />}
              </button>
            })}
          </div>
          {!filtered.length && <p className="tophub-picker-empty">
            {busy ? '正在查找榜单…' : state?.configured === false && !directory?.boards.length
              ? '保存密钥后会自动加载榜单。' : syncError && !directory?.boards.length
                ? '目录暂未加载。' : keyword ? '没有匹配的榜单。' : '这个分类暂无榜单。'}
          </p>}
        </div>
      </div>
    </div>
    <footer className="tophub-picker-footer">
      <div className="tophub-picker-selection">
        <span role="status">{selected ? '已选 ' + boardLabel(selected) : lastAdded ? '已添加 ' + lastAdded : '请选择一个榜单'}</span>
        {actionError && <span className="tophub-picker-error" role="alert">{actionError}</span>}
      </div>
      <button type="button" className="button secondary" onClick={onClose}>关闭</button>
      <button type="button" className="button primary"
        disabled={!selected || adding || managedIds.has('tophub-' + selected.hashid)}
        onClick={() => void addBoard()}><ListPlus size={16} aria-hidden="true" />{adding ? '添加中' : '添加到热榜平台'}</button>
    </footer>
  </ModalBase>
}
