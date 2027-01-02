const assert = require('node:assert/strict')
const { mkdirSync, readFileSync, readdirSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { app, BrowserWindow } = require('electron')

const assets = resolve(__dirname, '..', '..', '..', '..', 'movo', 'apps', 'user-web', 'dist', 'assets')
const cssName = readdirSync(assets).find(name => /^index-.*\.css$/.test(name))
if (!cssName) throw new Error('Build movo/apps/user-web before checking its Windows theme')
const css = readFileSync(resolve(assets, cssName), 'utf8')
const chatCss = readdirSync(assets).filter(name => /^ChatWindow-.*\.css$/.test(name))
  .map(name => readFileSync(resolve(assets, name), 'utf8')).join('\n')
const scope = chatCss.match(/\.eb-split-workspace\[(data-v-[\da-f]+)\]/)?.[1]
assert.ok(scope, 'Expected the split workspace in the production chat bundle')
const report = resolve(__dirname, '..', '..', '..', '.build-cache', 'windows-web-theme-check.json')
const markup = '<div class="eb-split-workspace" ' + scope + ' ><div class="bg-blue-50"></div></div><div class="skills-page"></div><div class="tools-page"></div><div class="knowledge-page"></div><div class="app-shell"><div class="skill-config-page"><div class="n-input-wrapper"></div></div><div class="tasks-page"></div><div class="usage-page"></div></div><div class="n-popover"><div class="quick-node-help">Help</div></div><div class="bg-amber-100 text-amber-950">Notice</div><div class="bg-emerald-50 text-emerald-900">Notice</div>'

const desktopSamples = `
  <header class="bg-white/80"></header>
  <div class="bg-blue-50/70"></div>
  <div class="activity-actions"><button></button></div>
  <div class="quota-notice"><p></p></div>
  <div class="desktop-compatibility-notice--inline"></div>
  <div class="assistant-svg-actions"><button></button></div>
`

async function inspect(window, rootClasses) {
  const page = `<!doctype html><html class="${rootClasses}"><meta charset="utf-8"><style>${css}${chatCss}</style>${markup}${desktopSamples}</html>`
  await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`)
  return window.webContents.executeJavaScript(`({
    header: getComputedStyle(document.querySelector('header')).backgroundColor,
    selection: getComputedStyle(document.querySelector('header + div')).backgroundColor,
    action: getComputedStyle(document.querySelector('.activity-actions button')).backgroundColor,
    quotaText: getComputedStyle(document.querySelector('.quota-notice p')).color,
    compatibility: getComputedStyle(document.querySelector('.desktop-compatibility-notice--inline')).backgroundColor,
    svgAction: getComputedStyle(document.querySelector('.assistant-svg-actions button')).color,
    bubble: getComputedStyle(document.querySelector('.eb-split-workspace .bg-blue-50')).backgroundColor,
    chat: getComputedStyle(document.querySelector('.eb-split-workspace')).backgroundColor,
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
    const webDark = await inspect(window, 'platform-windows theme-dark')
    const windowsLight = await inspect(window, 'platform-windows')
    const macDark = await inspect(window, 'theme-dark')
    const windowsDark = await inspect(window, 'platform-desktop platform-windows theme-dark')
    const desktopLight = await inspect(window, 'platform-desktop platform-windows')
    const macDesktop = await inspect(window, 'platform-desktop theme-dark')
    assert.equal(desktopLight.header, 'rgba(255, 255, 255, 0.8)')
    for (const desktop of [windowsDark, macDesktop]) {
      assert.equal(desktop.header, 'rgb(27, 42, 63)')
      assert.equal(desktop.selection, 'rgb(30, 58, 95)')
      assert.equal(desktop.action, 'rgb(23, 40, 62)')
      assert.equal(desktop.quotaText, 'rgb(255, 210, 138)')
      assert.equal(desktop.compatibility, 'rgb(66, 32, 6)')
      assert.equal(desktop.svgAction, 'rgb(148, 163, 184)')
    }
    assert.equal(webDark.chat, 'rgb(17, 24, 39)')
    assert.equal(webDark.bubble, 'rgb(30, 58, 95)')
    assert.equal(macDark.chat, webDark.chat)
    assert.equal(windowsLight.chat, 'rgb(255, 255, 255)')
    assert.equal(windowsDark.bubble, webDark.bubble)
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
    assert.equal(macDark.tools, windowsDark.tools)
    assert.equal(macDark.input, windowsDark.input)
    assert.equal(macDark.tooltip, windowsDark.tooltip)
    assert.deepEqual(macDark.warning, windowsDark.warning)
    assert.deepEqual(macDark.success, windowsDark.success)
    assert.notEqual(windowsLight.tools, windowsDark.tools)
    assert.notEqual(windowsLight.input, windowsDark.input)
    mkdirSync(resolve(report, '..'), { recursive: true })
    writeFileSync(report, JSON.stringify({ ok: true, webDark, windowsDark, windowsLight, macDark }, null, 2))
  } finally {
    window.destroy()
    app.quit()
  }
}).catch(error => {
  mkdirSync(resolve(report, '..'), { recursive: true })
  writeFileSync(report, JSON.stringify({ ok: false, error: String(error) }, null, 2))
  app.exit(1)
})
