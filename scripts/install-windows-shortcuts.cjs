const { app, shell } = require('electron')
const { existsSync, mkdirSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const { build } = require('../package.json')

app.whenReady().then(() => {
  if (process.platform !== 'win32') throw new Error('此脚本仅支持 Windows')
  const root = resolve(__dirname, '..')
  const icon = join(root, 'build', 'icon.ico')
  if (!existsSync(join(root, 'out', 'main', 'index.js'))) throw new Error('请先运行 npm run build')
  if (!existsSync(icon)) throw new Error('找不到心流图标')

  // 通过 Windows 的已知文件夹取当前位置，支持桌面重定向。
  const programs = execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Environment]::GetFolderPath("Programs")'
  ], { encoding: 'utf8', windowsHide: true }).trim()
  if (!programs) throw new Error('找不到当前用户的开始菜单目录')
  for (const folder of [app.getPath('desktop'), programs]) {
    mkdirSync(folder, { recursive: true })
    const shortcut = join(folder, build.nsis.shortcutName + '.lnk')
    const options = {
      target: process.execPath,
      args: '"."',
      cwd: root,
      description: '心流 · 本地创作工作台',
      icon,
      iconIndex: 0,
      appUserModelId: build.appId
    }
    if (!shell.writeShortcutLink(shortcut, options)) throw new Error('无法创建快捷方式 ' + shortcut)
    const actual = shell.readShortcutLink(shortcut)
    if (actual.target !== options.target || actual.cwd !== options.cwd || actual.args !== options.args ||
        actual.icon !== options.icon || actual.appUserModelId !== options.appUserModelId) {
      throw new Error('快捷方式核对失败 ' + shortcut)
    }
    console.log(shortcut)
  }
  app.quit()
}).catch(error => {
  console.error(error.message)
  app.exit(1)
})
