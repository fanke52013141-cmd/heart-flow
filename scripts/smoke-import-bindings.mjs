import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, sep } from 'node:path'
import { electron } from './lib/electron-test.mjs'

const root=await mkdtemp(resolve(tmpdir(),'moliu-import-bindings-'))
const app=await electron.launch({executablePath:resolve(process.env.MOLIU_EXECUTABLE||'node_modules/electron/dist/electron.exe'),args:process.env.MOLIU_EXECUTABLE?[]:['.'],env:{...process.env,MOLIU_USER_DATA_DIR:root}})
try {
  const page=await app.firstWindow()
// 本冒烟不依赖首启引导：预先标记完成，避免 reload 后引导遮罩挡住导航
  await page.evaluate(() => localStorage.setItem('moliu:first-creation-guide:v1', 'done'))
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(()=>!!window.moliu)
  const result=await page.evaluate(async()=> {
    const api=window.moliu
    const provider=await api.providers.save({displayName:'隔离模型路由测试',protocol:'openai-compatible',baseUrl:'http://127.0.0.1:1/v1',defaultModel:'test-model',enabled:true,isRelay:false,capabilities:{chat:true,jsonMode:true,streaming:false,vision:false,image:false},models:[{modelId:'test-model',displayName:'隔离测试模型',enabled:true,isDefault:true,reasoningVariants:[]}],apiKey:'isolated-test-key'})
    const prompt=(await api.prompts.list()).find(p=>p.key==='article.generate')
    const binding={providerId:provider.id,modelId:'test-model'}
    const boundVersion=await api.prompts.update({key:prompt.key,content:prompt.activeContent,modelBinding:binding})
    await api.prompts.update({key:prompt.key,content:prompt.activeContent,modelBinding:null})
    await api.prompts.restore({key:prompt.key,version:boundVersion})
    const active=(await api.prompts.list()).find(p=>p.key===prompt.key)
    let retiredImportBlocked = false
    try { await api.imports.preview({ kind: 'visual-plan', format: 'json', content: '{}' }) }
    catch { retiredImportBlocked = true }
    const article = await api.articles.save({ materialIds: [], manualOutline: '', status: 'draft', source: 'manual', rawMarkdown: '# 图片导入验收\n\n测试正文。' })
    return {binding:active.modelBinding,expected:binding,retiredImportBlocked,studioApi: Boolean(api.visuals.studio),articleId:article.id}
  })
  assert.deepEqual(result.binding,result.expected,'Historical prompt restore must restore the model route')
  assert.equal(result.retiredImportBlocked, true)
  assert.equal(result.studioApi, false)
  await page.evaluate(id => { location.hash = '/visuals?articleId=' + id }, result.articleId)
  await page.getByRole('heading', { name: '文章创作', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '智能配图', exact: true }).count(), 0)
  assert.match(await page.locator('link[rel="icon"]').getAttribute('href'), /heartflow-brand\.png$/)
  await page.getByText('图片与导出', { exact: true }).click()
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN4/eErAAWaAtFiNrgxAAAAAElFTkSuQmCC', 'base64')
  await page.locator('.local-image-import input[type=file]').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:pixel})
  await page.waitForFunction(async id => {
    const api = window.moliu.visuals
    const packs = await api.list(id)
    return (await Promise.all(packs.map(pack => api.listAssets(pack.id)))).flat().some(asset => asset.kind === 'inline')
  }, result.articleId)
  await page.waitForFunction(() => document.querySelector('textarea.article-markdown-editor')?.value.includes('moliu-asset://'))
  await page.reload()
  await page.evaluate(()=>{location.hash='/articles'})
  await page.getByRole('button',{name:'新建草稿',exact:true}).click()
  await page.getByRole('dialog',{name:'新建草稿',exact:true}).getByRole('button',{name:'模型',exact:true}).getByText('隔离测试模型',{exact:true}).waitFor()
  await page.keyboard.press('Escape')
  await page.reload()
  const persisted=await page.evaluate(async ()=>(await window.moliu.prompts.list()).find(p=>p.key==='article.generate').modelBinding)
  assert.deepEqual(persisted,result.expected)
  console.log('Import/binding Electron smoke passed: production IPC, prompt version restore, rendered default model, retired visual studio entry points blocked, reload persistence; no external model calls')
} finally {
  await app.close()
  if(root.startsWith(resolve(tmpdir())+sep)&&root.includes('moliu-import-bindings-'))await rm(root,{recursive:true,force:true})
}
