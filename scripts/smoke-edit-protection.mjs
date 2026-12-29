import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { electron } from './lib/electron-test.mjs'

const root = await mkdtemp(join(tmpdir(), 'moliu-edit-protection-'))
const app = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: ['.'],
  env: { ...process.env, MOLIU_USER_DATA_DIR: root } })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  const button = name => page.getByRole('button', { name, exact: true })
  const go = hash => page.evaluate(value => { location.hash = value }, hash)
  await go('/articles?import=1')
  const input = page.locator('[name=importMarkdown]')
  const sample = '# 标题\n\n' + ('文'.repeat(474) + '\n').repeat(400).slice(0, 189991) + 'Z90'
  assert.equal(sample.length, 190000)
  await input.fill(sample + '多')
  await page.getByText(/超出 1 个字符/).waitFor()
  assert.equal(await input.inputValue(), '')
  await input.fill(sample)
  await page.keyboard.insertText('多')
  await page.getByText(/超出 1 个字符/).waitFor()
  assert.equal(await input.inputValue(), sample)
  await button('从空白稿开始写').click()
  await button('放弃并新建空白稿').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await input.inputValue(), sample)
  assert.equal(await page.evaluate(async () => (await window.moliu.articles.listSummaries()).total), 0)
  await input.fill('# 短稿\n\n正文Z90')
  await button('导入粘贴内容').click()
  await page.locator('.article-editor-head').waitFor()
  const articleId = await page.evaluate(async () => (await window.moliu.articles.listSummaries()).items[0].id)
  await go('/publishing?articleId=' + articleId)
  const title = page.locator('[name=publishTitle]')
  const digest = page.locator('[name=digest]')
  await title.fill('借'.repeat(33))
  await digest.fill('晚班已核实周六开放')
  for (const label of ['返回正文', '文章创作']) {
    await button(label).click()
    await page.getByRole('dialog', {name:'发布信息尚未保存'}).getByRole('button', { name:'取消' }).click()
    assert.equal(await digest.inputValue(), '晚班已核实周六开放')
  }
  // Electron handles beforeunload in the main process. Suppress Playwright's automatic dialog response.
  page.once('dialog', () => {})
  await app.evaluate(({ dialog, BrowserWindow }) => {
    globalThis.closeChecks = 0
    dialog.showMessageBoxSync = () => { globalThis.closeChecks++; return 0 }
    BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('publishing')).close()
  })
  await page.waitForTimeout(250)
  assert.equal(await app.evaluate(() => globalThis.closeChecks), 1)
  assert.equal(await digest.inputValue(), '晚班已核实周六开放')
  await title.fill('短标题')
  await button('返回正文').click()
  await page.locator('.article-editor-head').waitFor()
  assert.equal(await page.evaluate(async id => (await window.moliu.publishing.getForm(id)).digest, articleId), '晚班已核实周六开放')
  await button('素材库').click()
  await button('添加文字摘录').click()
  const field = page.locator('[name=summary]')
  await field.fill('甲'.repeat(2997) + 'Z90')
  await field.evaluate(el => {
    el.setSelectionRange(0, 1)
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', '甲乙')
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles:true, cancelable:true, clipboardData }))
  })
  await page.getByText(/超出 1 个字符/).waitFor()
  assert.equal(await field.inputValue(), '甲'.repeat(2997) + 'Z90')
  console.log('Edit protection passed: 190000/3000, selection, blank cancel, release title/digest and navigation')
} finally {
  await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1 }).catch(() => {})
  await app.close()
  if (root.startsWith(join(tmpdir(), 'moliu-edit-protection-'))) await rm(root, { recursive: true, force: true })
}
