const assert = require('node:assert/strict')
const { mkdirSync, readFileSync, readdirSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { app, BrowserWindow } = require('electron')

const assets = resolve(__dirname, '..', '..', '..', '..', 'movo', 'apps', 'user-web', 'dist', 'assets')
const cssName = readdirSync(assets).find(name => /^index-.*\.css$/.test(name))
if (!cssName) throw new Error('Build movo/apps/user-web before checking its Windows theme')
const css = readFileSync(resolve(assets, cssName), 'utf8')
const report = resolve(__dirname, '..', '..', '..', '.build-cache', 'windows-web-theme-check.json')
const markup = '<div class="browser-workspace"></div><div class="skills-page"></div><div class="tools-page"></div><div class="knowledge-page"></div><div class="app-shell"><div class="skill-config-page"><div class="n-input-wrapper"></div></div><div class="tasks-page"></div><div class="usage-page"></div></div><div class="n-popover"><div class="quick-node-help">Help</div></div><div class="bg-amber-100 text-amber-950">Notice</div><div class="bg-emerald-50 text-emerald-900">Notice</div>'

async function inspect(window, rootClasses) {
  const page = `<!doctype html><html class="${rootClasses}"><meta charset="utf-8"><style>${css}</style>${markup}</html>`
  await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`)
  return window.webContents.executeJavaScript(`({
    chat: getComputedStyle(document.querySelector('.browser-workspace')).backgroundColor,
    skills: getComputedStyle(document.querySelector('.skills-page')).backgroundColor,
    tools: getComputedStyle(document.querySelector('.tools-page')).backgroundColor,
    knowledge: getComputedStyle(document.querySelector('.knowledge-page')).backgroundColor,
    workflow: getComputedStyle(document.querySelector('.skill-config-page')).backgroundColor,
    tasks: getComputedStyle(document.querySelector('.tasks-page')).backgroundColor,
    usage: getComputedStyle(document.querySelector('.usage-page')).backgroundColor,
    input: getComputedStyle(document.querySelector('.n-input-wrapper')).backgroundColor,
    tooltip: getComputedStyle(document.querySelector('.n-popover')).backgroundColor,
    warning: [getComputedStyle(document.querySelector('.bg-amber-100')).backgroundColor, getComputedStyle(document.querySelector('.text-amber-950')).color],
    success: [getComputedStyle(document.querySelector('.bg-emerald-50')).backgroundColor, getComputedStyle(document.querySelector('.text-emerald-900')).color],
  })`)
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  try {
    const windowsDark = await inspect(window, 'platform-windows theme-dark')
    const windowsLight = await inspect(window, 'platform-windows')
    const macDark = await inspect(window, 'theme-dark')
    assert.equal(windowsDark.tools, 'rgb(15, 23, 42)')
    assert.equal(windowsDark.chat, 'rgb(17, 24, 39)')
    assert.equal(windowsDark.skills, 'rgb(15, 23, 42)')
    assert.equal(windowsDark.knowledge, 'rgb(15, 23, 42)')
    assert.equal(windowsDark.workflow, 'rgb(17, 27, 43)')
    assert.equal(windowsDark.tasks, 'rgb(17, 27, 43)')
    assert.equal(windowsDark.usage, 'rgb(17, 27, 43)')
    assert.equal(windowsDark.input, 'rgb(23, 40, 62)')
    assert.equal(windowsDark.tooltip, 'rgb(30, 45, 67)')
    assert.deepEqual(windowsDark.warning, ['rgb(67, 53, 31)', 'rgb(255, 224, 170)'])
    assert.deepEqual(windowsDark.success, ['rgb(24, 62, 55)', 'rgb(165, 236, 209)'])
    assert.notEqual(macDark.tools, windowsDark.tools)
    assert.notEqual(macDark.input, windowsDark.input)
    assert.notEqual(macDark.tooltip, windowsDark.tooltip)
    assert.deepEqual(macDark.warning, windowsLight.warning)
    assert.deepEqual(macDark.success, windowsLight.success)
    assert.notEqual(windowsLight.tools, windowsDark.tools)
    assert.notEqual(windowsLight.input, windowsDark.input)
    mkdirSync(resolve(report, '..'), { recursive: true })
    writeFileSync(report, JSON.stringify({ ok: true, windowsDark, windowsLight, macDark }, null, 2))
  } finally {
    window.destroy()
    app.quit()
  }
}).catch(error => {
  mkdirSync(resolve(report, '..'), { recursive: true })
  writeFileSync(report, JSON.stringify({ ok: false, error: String(error) }, null, 2))
  app.exit(1)
})
