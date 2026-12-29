import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AppDatabase } from '../src/main/database.js'
import { WorkspaceService } from '../src/main/services/workspace-service.js'
import { renderLayoutLongImage } from '../src/main/services/layout-long-image.js'

vi.mock('electron', () => ({ dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) } }))
vi.mock('../src/main/services/layout-long-image.js', () => ({ renderLayoutLongImage: vi.fn() }))

const layout = { title: '稿件', html: '<p>原文</p>', plainText: '原文' }

describe('公众号排版稿长图导出', () => {
  let root: string
  let db: AppDatabase
  let workspace: WorkspaceService

  function save(platform: 'xiaohongshu' | 'wechat', html = layout.html, plainText = layout.plainText): string {
    const article = db.saveArticle({ materialIds: [], manualOutline: '', status: 'locked', source: 'manual', rawMarkdown: '# 稿件\n\n原文' })
    return db.saveArticleLayout({
      articleId: article.id, articleVersionId: article.currentVersionId, articleStatusSnapshot: 'locked',
      platform, title: layout.title, html, plainText
    }).id
  }

  beforeEach(async () => {
    vi.resetAllMocks()
    root = await mkdtemp(join(tmpdir(), 'moliu-layout-image-'))
    db = new AppDatabase(':memory:')
    workspace = new WorkspaceService(db, root)
    vi.mocked(renderLayoutLongImage).mockResolvedValue(Buffer.from('single'))
  })

  afterEach(async () => {
    db.close()
    await rm(root, { recursive: true, force: true })
  })

  it('不传模式仍导出一张 PNG，重复导出不覆盖同名文件', async () => {
    const input = { layoutId: save('wechat'), targetDir: root }
    const a = await workspace.exportLayoutLongImage(input)
    const b = await workspace.exportLayoutLongImage(input)
    expect(a.path).toMatch(/\.png$/)
    expect(a).not.toHaveProperty('pageCount')
    expect(a.path).not.toBe(b.path)
    expect(await readFile(a.path!, 'utf8')).toBe('single')
    expect(renderLayoutLongImage).toHaveBeenCalledWith(layout.html)
  })

  it('渲染期间版本发生变化，不能继续导出旧稿', async () => {
    const input = { layoutId: save('wechat'), targetDir: root }
    const article = db.getArticle(db.getArticleLayout(input.layoutId)!.articleId)!
    vi.mocked(renderLayoutLongImage).mockImplementationOnce(async () => {
      db.saveArticle({ ...article, source: 'manual', rawMarkdown: '# 新版本\n\n新正文。' })
      return Buffer.from('old')
    })
    await expect(workspace.exportLayoutLongImage(input)).rejects.toThrow('新版本')
    await expect(workspace.exportLayoutLongImage(input)).rejects.toThrow('新版本')
    await expect(workspace.exportLayout(input)).rejects.toThrow('新版本')
    expect(renderLayoutLongImage).toHaveBeenCalledTimes(1)
    expect(await readdir(root)).toEqual([])
  })

  it('历史图文快照保留原样，不进入公众号长图导出', async () => {
    const layoutId = save('xiaohongshu')
    await expect(workspace.exportLayoutLongImage({ layoutId, targetDir: root })).rejects.toThrow('微信公众号')
    expect(db.getArticleLayout(layoutId)).toMatchObject({ ...layout, platform: 'xiaohongshu' })
    expect(renderLayoutLongImage).not.toHaveBeenCalled()
    expect(await readdir(root)).toEqual([])
  })

  it('用户取消或选择越界路径时不截图、不写文件', async () => {
    const input = { layoutId: save('wechat') }
    await expect(workspace.exportLayoutLongImage(input)).resolves.toEqual({ path: null })
    await expect(workspace.exportLayoutLongImage({ ...input, targetDir: tmpdir() })).rejects.toThrow('数据目录')
    expect(renderLayoutLongImage).not.toHaveBeenCalled()
    expect(await readdir(root)).toEqual([])
  })

  it('截图失败不留下半成品，不删除已有交付', async () => {
    const input = { layoutId: save('wechat'), targetDir: root }
    const good = await workspace.exportLayoutLongImage(input)
    vi.mocked(renderLayoutLongImage).mockRejectedValueOnce(new Error('无法截图'))
    await expect(workspace.exportLayoutLongImage(input)).rejects.toThrow('无法截图')
    expect(await readFile(good.path!, 'utf8')).toBe('single')
    expect(await readdir(root)).toHaveLength(1)
  })
})
