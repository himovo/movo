const assert = require('node:assert/strict')
const fs = require('node:fs')
const { resolve } = require('node:path')
const { app, BrowserWindow } = require('electron')
const root = resolve(process.env.MOVO_SOURCE_DIR || resolve(__dirname, '../../..'))
const { parse, compileStyle } = require(resolve(root, 'apps/user-web/node_modules/@vue/compiler-sfc'))
const filename = resolve(root, 'apps/user-web/src/components/knowledge/PdfDocumentViewer.vue')
const source = parse(fs.readFileSync(filename, 'utf8')).descriptor.styles[0].content
const css = compileStyle({ source, filename, id: 'data-v-test', scoped: true }).code
const original = compileStyle({ source: source.slice(0, source.indexOf(':global(')), filename, id: 'data-v-test', scoped: true }).code
const markup = '<div data-v-test class="pdf-viewer"><div data-v-test class="pdf-toolbar"><button data-v-test>+</button></div><div data-v-test class="pdf-viewport"><div data-v-test class="pdf-page"><canvas data-v-test></canvas></div><div data-v-test class="viewer-state">Loading</div></div></div>'
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false })
  try {
    await window.loadURL('about:blank')
    for (const theme of ['theme-dark', 'platform-desktop theme-dark', 'platform-windows theme-dark', 'platform-desktop platform-windows theme-dark', '']) {
      const inspect = style => window.webContents.executeJavaScript(`
        document.documentElement.className = ${JSON.stringify(theme)};
        document.head.innerHTML = ${JSON.stringify('<style>' + style + '</style>')};
        document.body.innerHTML = ${JSON.stringify(markup)};
        ['.pdf-viewer', '.pdf-toolbar', '.pdf-toolbar button', 'canvas', '.viewer-state'].map(s => {
          const style = getComputedStyle(document.querySelector(s));
          return [style.backgroundColor, style.color];
        });
      `)
      const before = await inspect(original)
      const after = await inspect(css)
      if (!theme || theme.includes('platform-windows')) assert.deepEqual(after, before)
      else {
        assert.equal(after[0][0], 'rgb(17, 24, 39)')
        assert.equal(after[1][0], 'rgb(24, 34, 53)')
        assert.equal(after[2][1], 'rgb(203, 213, 225)')
      }
      assert.deepEqual(after[3], before[3], 'Document canvas must retain its original colors')
      console.log('PASS', theme || 'light')
    }
  } finally {
    window.destroy()
    app.quit()
  }
}).catch(error => { console.error(error); app.exit(1) })
