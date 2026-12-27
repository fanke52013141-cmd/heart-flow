import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppDatabase } from '../src/main/database.js'
import type { KeyStore } from '../src/main/security/key-store.js'
import { HotspotService } from '../src/main/services/hotspot-service.js'
import { TopHubService } from '../src/main/services/tophub-service.js'

const dbs: AppDatabase[] = []
const board = (hashid: string) => ({ hashid, name: '示例平台', display: '热榜', cid: '2' })
function fixture() {
  const db = new AppDatabase(':memory:')
  dbs.push(db)
  const keys = { encrypt: (v: string) => Buffer.from(v), decrypt: (v: Buffer) => v.toString() } as KeyStore
  const fetchMock = vi.fn<typeof fetch>()
  const service = new TopHubService(db, keys, fetchMock)
  const response = (data: unknown, status = 200) => Response.json({ error: status !== 200, status, data })
  return { db, service, keys, fetchMock, response }
}
afterEach(() => { while (dbs.length) dbs.pop()?.close() })

describe('TopHub 目录与单榜刷新', () => {
  it('保存密钥、读取页面状态、加入榜单都不拉取收费内容，目录可分页续跑', async () => {
    const { db, service, keys, fetchMock, response } = fixture()
    service.saveKey('isolated-fixture')
    expect(service.state().configured).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockResolvedValueOnce(response(Array.from({ length: 100 }, (_, i) => board('Ab' + i))))
    const pending = service.syncPage()
    expect(service.syncPage()).toBe(pending)
    const first = await pending
    expect(first.nextPage).toBe(2)
    const next = new TopHubService(db, keys, fetchMock)
    fetchMock.mockResolvedValueOnce(response([{ ...board('Ab0'), cid: '0' }, { ...board('ab0'), cid: '-1' }]))
    const directory = await next.syncPage()
    expect(directory.boards).toHaveLength(101)
    expect(directory.nextPage).toBeNull()
    expect(directory.boards[0]).toMatchObject({ hashid: 'Ab0', categoryId: 0 })
    expect(directory.boards.at(-1)).toMatchObject({ hashid: 'ab0', categoryId: -1 })
    const source = next.add('Ab0')
    expect(source).toMatchObject({ id: 'tophub-Ab0', manualRefresh: true })
    expect(next.add('Ab0')).toEqual(source)
    expect(next.state().snapshots).toEqual([])
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://api.tophubdata.com/nodes?p=1', 'https://api.tophubdata.com/nodes?p=2'
    ])
  })

  it('重新同步旧版目录，恢复其他与小工具的官方分类并遵守接口顺序', async () => {
    const { db, service, fetchMock, response } = fixture()
    service.saveKey('isolated-fixture')
    db.settings.set('tophub:directory', {
      boards: [
        { hashid: 'Ab', name: '其他榜单', display: '热榜' },
        { hashid: 'Xy', name: '小工具榜单', display: '热榜' }
      ],
      nextPage: null
    })
    expect(service.state().directory).toMatchObject({ nextPage: 1, boards: [{ hashid: 'Ab' }, { hashid: 'Xy' }] })
    fetchMock.mockResolvedValueOnce(response([{ ...board('Xy'), cid: '-1' }, { ...board('Ab'), cid: '0' }]))
    const directory = await service.syncPage()
    expect(directory.nextPage).toBeNull()
    expect(directory.boards.map(({ hashid, categoryId }) => [hashid, categoryId])).toEqual([['Xy', -1], ['Ab', 0]])
    expect(service.state().directory.nextPage).toBeNull()
  })

  it('手动单榜并发只请求一次，失败后保留成功缓存，不自动重试', async () => {
    const { db, service, keys, fetchMock, response } = fixture()
    service.saveKey('isolated-fixture')
    fetchMock.mockResolvedValueOnce(response([board('Ab')]))
    await service.syncPage()
    const source = service.add('Ab')
    fetchMock.mockResolvedValueOnce(response({ hashid: 'Ab', items: [
      { title: '示例热点', url: 'https://example.com/news#part', description: '摘要', extra: '200 热' },
      { title: '链接不可用', url: 'javascript:void(0)', extra: { unexpected: true } }
    ] }))
    const request = service.refreshOne(source.id)
    expect(service.refreshOne(source.id)).toBe(request)
    const snapshot = await request
    expect(snapshot.items[0]).toMatchObject({ rank: 1, url: 'https://example.com/news', hotValue: '200 热' })
    expect(snapshot.items[1]).toMatchObject({ rank: 2, url: '' })
    expect(fetchMock.mock.calls[1]).toEqual([
      'https://api.tophubdata.com/nodes/Ab',
      expect.objectContaining({ headers: { Authorization: 'isolated-fixture' }, redirect: 'error' })
    ])
    fetchMock.mockRejectedValueOnce(new Error('fake timeout'))
    await expect(service.refreshOne(source.id)).rejects.toThrow('未收到 TopHub 响应')
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const reopened = new TopHubService(db, keys, fetchMock)
    expect(reopened.state().snapshots).toEqual([snapshot])
    service.clearKey()
    expect(reopened.state().configured).toBe(false)
    await expect(reopened.refreshOne(source.id)).rejects.toThrow('Access Key')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('普通刷新服务只处理内置源，传入 TopHub ID 也不会查询付费接口', async () => {
    const mock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ code: 200, routes: [{ name: 'zhihu', path: '/zhihu' }] }))
      .mockResolvedValueOnce(Response.json({ code: 200, title: '知乎', updateTime: '2026-12-27', data: [] }))
    try {
      const service = new HotspotService({ start: async () => 'http://127.0.0.1:1', status: () => ({ running: true }) } as never)
      await service.bootstrap()
      expect(await service.refresh(['tophub-Ab'])).toEqual([])
      await service.refresh()
      expect(mock.mock.calls.map(([url]) => url)).toEqual(['http://127.0.0.1:1/all', 'http://127.0.0.1:1/zhihu?limit=50'])
    } finally { mock.mockRestore() }
  })
})
