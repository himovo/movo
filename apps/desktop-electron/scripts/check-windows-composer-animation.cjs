const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')

async function main() {
  const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
  await window.loadURL('data:text/html,<html class="theme-dark reduce-motion"><body><div class="app-shell--desktop"><div class="composer-action"><svg class="composer-action__ring" viewBox="0 0 44 44"><rect class="composer-action__ring-dash" x="3" y="3" width="38" height="38" rx="11" pathLength="100" stroke-dasharray="18 90" /></svg></div></div></body></html>')
  await window.webContents.insertCSS(':where(html.reduce-motion) * { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; }')
  await window.webContents.insertCSS('@media (prefers-reduced-motion: reduce) { .composer-action__ring-dash { animation: none; } }')
  await window.webContents.insertCSS(readFileSync(resolve(__dirname, '../assets/windows-chat-controls-theme.css'), 'utf8'), { cssOrigin: 'user' })
  const snapshot = () => window.webContents.executeJavaScript(`(() => {
    const ring = document.querySelector('.composer-action__ring');
    const dash = document.querySelector('.composer-action__ring-dash');
    const style = getComputedStyle(dash);
    return { reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      name: style.animationName, duration: style.animationDuration,
      count: style.animationIterationCount,
      ringTransform: getComputedStyle(ring).transform,
      dashOffset: style.strokeDashoffset };
  })()`)
  const first = await snapshot()
  await new Promise(resolve => setTimeout(resolve, 180))
  const second = await snapshot()
  const report = { first, second }
  if (process.env.MOVO_ANIMATION_CHECK_OUTPUT) {
    writeFileSync(process.env.MOVO_ANIMATION_CHECK_OUTPUT, JSON.stringify(report, null, 2))
  }
  console.log(JSON.stringify(report, null, 2))
  if (first.duration !== '1.4s' || first.count !== 'infinite' ||
      first.ringTransform !== second.ringTransform || first.dashOffset === second.dashOffset) {
    throw new Error('Windows composer dash is not moving along a fixed outline')
  }
  window.destroy()
}

app.whenReady().then(main).then(() => app.quit(), error => {
  if (process.env.MOVO_ANIMATION_CHECK_OUTPUT) {
    writeFileSync(process.env.MOVO_ANIMATION_CHECK_OUTPUT, JSON.stringify({ error: String(error) }))
  }
  console.error(error)
  app.exit(1)
})
