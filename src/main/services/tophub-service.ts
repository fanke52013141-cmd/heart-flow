import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { HotItem, HotSource, HotSourceResult } from '../../shared/contracts.js'
import type { TopHubBoard, TopHubDirectory, TopHubState } from '../../shared/tophub.js'
import type { AppDatabase } from '../database.js'
import type { KeyStore } from '../security/key-store.js'
import { resolveExternalUrl } from '../../shared/domain.js'

export const TOPHUB_KEY_SETTING = 'tophub:encrypted-key'
const DIRECTORY = 'tophub:directory'
const DIRECTORY_VERSION = 2
const SELECTED = 'tophub:boards'
const snapshotKey = (id: string) => 'tophub:snapshot:' + id
export const topHubHash = z.string().regex(/^[A-Za-z0-9]{1,80}$/)
export const topHubSourceId = z.string().regex(/^tophub-[A-Za-z0-9]{1,80}$/)
const boardSchema = z.object({
  hashid: topHubHash, name: z.string().trim().min(1).max(150), display: z.string().trim().max(150),
  domain: z.string().max(250).optional(), logo: z.string().max(2048).optional(),
  categoryId: z.number().int().optional()
})
const directorySchema = z.object({
  boards: z.array(boardSchema).max(100_000), nextPage: z.number().int().positive().nullable(),
  fetchedAt: z.string().optional(), version: z.number().int().optional()
})
const envelope = z.object({ error: z.boolean(), status: z.coerce.number(), data: z.unknown() })
const itemSchema = z.object({ title: z.string().trim().min(1), url: z.unknown().optional(),
  description: z.unknown().optional(), thumbnail: z.unknown().optional(), extra: z.unknown().optional() })
const clean = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : ''
function httpsUrl(raw: unknown): string | undefined {
  const url = resolveExternalUrl(raw)
  return url?.protocol === 'https:' ? url.href : undefined
}
function asSource(board: TopHubBoard): HotSource {
  return {
    id: 'tophub-' + board.hashid, path: '/nodes/' + board.hashid, manualRefresh: true, logo: board.logo,
    displayName: [board.name, board.display].filter(Boolean).join(' · ')
  }
}
function parseBoard(raw: unknown): TopHubBoard | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const row = raw as Record<string, unknown>
  const category = typeof row.cid === 'number' || (typeof row.cid === 'string' && /^-?\d+$/.test(row.cid.trim()))
    ? Number(row.cid) : undefined
  const parsed = boardSchema.safeParse({
    hashid: row.hashid, name: clean(row.name, 150), display: clean(row.display, 150),
    domain: clean(row.domain, 250), logo: httpsUrl(row.logo), categoryId: Number.isSafeInteger(category) ? category : undefined
  })
  return parsed.success ? parsed.data : undefined
}

export class TopHubService {
  private catalogPage?: Promise<TopHubDirectory>
  private readonly pending = new Map<string, Promise<HotSourceResult>>()

  constructor(private readonly db: AppDatabase, private readonly keys: KeyStore,
    private readonly request: typeof fetch = fetch) {}

  private secret(): string {
    return this.db.settings.get(TOPHUB_KEY_SETTING, z.string(), '')
  }
  saveKey(key: string): void {
    this.db.settings.set(TOPHUB_KEY_SETTING, this.keys.encrypt(key).toString('base64'))
  }
  clearKey(): void {
    this.db.settings.remove(TOPHUB_KEY_SETTING)
  }
  private boards(): TopHubBoard[] {
    return this.db.settings.get(SELECTED, z.array(boardSchema), [])
  }
  private directory(): z.infer<typeof directorySchema> {
    return this.db.settings.get(DIRECTORY, directorySchema, { boards: [], nextPage: 1, version: DIRECTORY_VERSION })
  }
  state(): TopHubState {
    const sources = this.boards().map(asSource)
    const snapshots = sources.flatMap(source => {
      const saved = this.db.settings.get(snapshotKey(source.id), z.custom<HotSourceResult>(value =>
        !!value && typeof value === 'object' && (value as HotSourceResult).status === 'ready' &&
        typeof (value as HotSourceResult).updateTime === 'string' && Array.isArray((value as HotSourceResult).items)).nullable(), null)
      return saved ? [{ ...saved, source }] : []
    })
    const cached = this.directory()
    // Older catalog entries discarded the distinction between categories 0 and -1.
    const directory = cached.version === DIRECTORY_VERSION ? cached : { ...cached, nextPage: 1 }
    return { preferences: this.db.listHotSourcePreferences(), configured: Boolean(this.secret()), directory, sources, snapshots }
  }
  syncPage(restart = false): Promise<TopHubDirectory> {
    if (this.catalogPage) return this.catalogPage
    this.catalogPage = this.syncDirectoryPage(restart).finally(() => { this.catalogPage = undefined })
    return this.catalogPage
  }
  private async syncDirectoryPage(restart: boolean): Promise<TopHubDirectory> {
    const cached = this.directory()
    const current = restart || cached.version !== DIRECTORY_VERSION ? { boards: [], nextPage: 1 } : cached
    const page = current.nextPage
    if (page === null) return cached
    const rows = z.array(z.unknown()).max(100).parse(await this.load('/nodes?p=' + page))
    const boards = new Map(current.boards.map(board => [board.hashid, board]))
    for (const raw of rows) {
      const board = parseBoard(raw)
      if (board) boards.set(board.hashid, board)
    }
    if (rows.length && !rows.some(row => parseBoard(row))) throw new Error('榜单目录格式无效')
    if (page > 1 && rows.length === 100 && boards.size === current.boards.length) {
      throw new Error('TopHub 返回了重复的目录页，已保留同步进度')
    }
    const result = { boards: [...boards.values()], nextPage: rows.length < 100 ? null : page + 1, fetchedAt: new Date().toISOString(), version: DIRECTORY_VERSION }
    this.db.settings.set(DIRECTORY, result, directorySchema)
    return result
  }
  add(hashid: string): HotSource {
    const boards = this.boards()
    const existing = boards.find(board => board.hashid === hashid)
    if (existing) return asSource(existing)
    const board = this.directory().boards.find(candidate => candidate.hashid === hashid)
    if (!board) throw new Error('请先同步榜单目录')
    if (boards.length >= 100) throw new Error('最多管理 100 个 TopHub 榜单')
    const source = asSource(board)
    this.db.atomic(() => {
      this.db.settings.set(SELECTED, [...boards, board])
      const preferences = this.db.listHotSourcePreferences()
      // Re-adding a previously removed board must not resurrect its old visibility.
      const former = preferences.find(preference => preference.sourceId === source.id)
      if (former) this.db.saveHotSourcePreferences([{ sourceId: source.id, hidden: true, sortOrder: former.sortOrder }])
    })
    return source
  }
  remove(sourceId: string): void {
    if (this.pending.has(sourceId)) throw new Error('请等待榜单刷新完成')
    this.db.atomic(() => {
      this.db.settings.set(SELECTED, this.boards().filter(board => asSource(board).id !== sourceId))
      this.db.settings.remove(snapshotKey(sourceId))
    })
  }
  refreshOne(sourceId: string): Promise<HotSourceResult> {
    const pending = this.pending.get(sourceId)
    if (pending) return pending
    const board = this.boards().find(item => asSource(item).id === sourceId)
    if (!board) return Promise.reject(new Error('榜单未加入管理'))
    const task = this.fetchBoard(board).finally(() => this.pending.delete(sourceId))
    this.pending.set(sourceId, task)
    return task
  }
  private async fetchBoard(board: TopHubBoard): Promise<HotSourceResult> {
    const source = asSource(board)
    const raw = z.object({ hashid: topHubHash.optional(), items: z.array(z.unknown()) }).parse(await this.load(source.path))
    if (raw.hashid && raw.hashid !== board.hashid) throw new Error('返回的榜单与所选榜单不一致')
    const updateTime = new Date().toISOString()
    const items: HotItem[] = []
    const seen = new Set<string>()
    raw.items.slice(0, 500).forEach((entry, index) => {
      const parsed = itemSchema.safeParse(entry)
      if (!parsed.success) return
      const data = parsed.data
      const url = resolveExternalUrl(data.url)
      if (url) url.hash = ''
      const title = data.title.slice(0, 500)
      const id = createHash('sha256').update(source.id + '\n' + (url?.href ?? title)).digest('hex').slice(0, 32)
      if (seen.has(id)) return
      seen.add(id)
      const desc = clean(data.description, 2000)
      const hotValue = typeof data.extra === 'number' ? String(data.extra) : clean(data.extra, 80)
      items.push({ id, title, desc, pic: httpsUrl(data.thumbnail), url: url?.href ?? '', source: source.id,
        sourceTitle: board.name, subtitle: board.display, rank: index + 1, updateTime, hotValue: hotValue || undefined,
        rawJson: JSON.stringify({ title, desc, url: url?.href, hotValue }) })
    })
    if (raw.items.length && !items.length) throw new Error('榜单条目格式无效，已保留上次结果')
    const result: HotSourceResult = { source, status: 'ready', subtitle: board.display, updateTime, items }
    this.db.settings.set(snapshotKey(source.id), result)
    return result
  }
  private async load(path: string): Promise<unknown> {
    const encrypted = this.secret()
    if (!encrypted) throw new Error('请先在模型配置中保存 TopHub Access Key')
    const key = this.keys.decrypt(Buffer.from(encrypted, 'base64'))
    let response: Response
    try {
      response = await this.request('https://api.tophubdata.com' + path, {
        headers: { Authorization: key }, redirect: 'error', signal: AbortSignal.timeout(12_000)
      })
    } catch {
      throw new Error('未收到 TopHub 响应。已停止请求，用量以 TopHub 账单为准')
    }
    const payload = envelope.safeParse(await response.json().catch(() => null))
    const status = payload.success ? payload.data.status : response.status
    if (status === 100201 || response.status === 401) throw new Error('TopHub 授权失败，请检查 Access Key')
    if (status === 100202 || response.status === 403) throw new Error('TopHub 拒绝访问，请检查密钥和 IP 白名单')
    if (status === 100300 || response.status === 402) throw new Error('TopHub 余额不足')
    if (!response.ok || !payload.success || payload.data.error || status !== 200) throw new Error('TopHub 未返回有效结果')
    return payload.data.data
  }
}
