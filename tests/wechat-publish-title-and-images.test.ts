import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppDatabase } from '../src/main/database.js'
import { ArticleLayoutService } from '../src/main/services/article-layout-service.js'
import { WechatPublishService } from '../src/main/services/wechat-publish-service.js'
import type { KeyStore } from '../src/main/security/key-store.js'
import type { VisualAssetService } from '../src/main/services/visual-asset-service.js'

const databases: AppDatabase[] = []

function database(): AppDatabase {
  const value = new AppDatabase(':memory:')
  databases.push(value)
  return value
}

function service(db: AppDatabase): WechatPublishService {
  db.saveWechatPublishChannel({ appId: 'wx-expected', enabled: true }, Buffer.from('secret'))
  return new WechatPublishService(
    db,
    { readWechatPublishSecret: () => 'secret' } as unknown as KeyStore,
    { readAssetFile: async () => Buffer.from('image') } as unknown as VisualAssetService,
    'https://wechat.test'
  )
}

afterEach(() => {
  for (const value of databases.splice(0)) value.close()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('公众号发布标题覆盖', () => {
  it('校验、交付快照和微信草稿请求始终使用发布标题', async () => {
    const db = database()
    const article = db.saveArticle({ rawMarkdown: '# 原始排版标题\n\n正文', source: 'manual', status: 'draft', materialIds: [], manualOutline: '' })
    const layout = new ArticleLayoutService(db).create({ articleId: article.id, platform: 'wechat' })
    const publisher = service(db)
    const bodies: Array<{ articles: Array<{ title: string }> }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, input?: RequestInit) => {
      if (url.includes('/token?')) return Response.json({ access_token: 'token', expires_in: 7200 })
      bodies.push(JSON.parse(String(input?.body)))
      return Response.json({ media_id: 'draft-1' })
    }))

    const publication = await publisher.pushDraft({
      articleId: article.id,
      layoutId: layout.id,
      thumbMediaId: 'cover-media-id',
      publishTitle: '发布时改写的标题'
    })

    expect(publication.title).toBe('发布时改写的标题')
    expect(publication.snapshot?.input.publishTitle).toBe('发布时改写的标题')
    expect(bodies[0]?.articles[0]).toMatchObject({ content: expect.stringContaining('正文'), thumb_media_id: 'cover-media-id' })
    expect(bodies[0]?.articles[0]).not.toHaveProperty('image_info')
    expect(bodies[0]?.articles[0]?.title).toBe('发布时改写的标题')
    expect((await publisher.preflight({ articleId: article.id, layoutId: layout.id, thumbMediaId: 'cover-media-id', publishTitle: '预检标题' })).title).toBe('预检标题')
  })
})
