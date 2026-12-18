const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')

const scale = Number(process.argv[2])
if (![1, 1.25].includes(scale)) throw new Error('Expected scale 1 or 1.25')
app.commandLine.appendSwitch('force-device-scale-factor', String(scale))

const outputDir = resolve(__dirname, '..', 'release-theme-check', 'typography')
const sample = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
  body{margin:0;padding:32px;background:#f3f7fc;color:#172a47}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:24px}
  section{min-height:315px;padding:24px;background:#fff;border:1px solid #d9e3f0;border-radius:16px}
  .old{font-family:"Segoe UI Variable","Microsoft YaHei UI","Noto Sans CJK SC",sans-serif}
  .new{font-family:"Segoe UI","Microsoft YaHei UI","Microsoft YaHei",sans-serif}
  h2{margin:0 0 18px;font-size:22px}
  .old h2{font-weight:650;letter-spacing:-.025em}.new h2{font-weight:600}
  p{font-size:16px;line-height:1.7;margin:0 0 12px}
  small{font-size:13px;color:#52677f}
</style><div class="grid">
  <section class="old"><h2>旧字体 · MOVO 工作台</h2><p>帮我审一下这个合同。已完成审阅，批注副本已生成。</p><p>我方主体为北京某科技有限公司，合同中列明为甲方。请查看审核意见。</p><small>Processed · 5 activities · 47s · New chat</small></section>
  <section class="new"><h2>新字体 · MOVO 工作台</h2><p>帮我审一下这个合同。已完成审阅，批注副本已生成。</p><p>我方主体为北京某科技有限公司，合同中列明为甲方。请查看审核意见。</p><small>Processed · 5 activities · 47s · New chat</small></section>
</div></html>`

app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 1100, height: 460, show: false, webPreferences: { offscreen: true } })
  try {
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(sample)}`)
    await new Promise(resolve => setTimeout(resolve, 350))
    mkdirSync(outputDir, { recursive: true })
    const image = await window.webContents.capturePage()
    const target = resolve(outputDir, `windows-fonts-${scale}.png`)
    writeFileSync(target, image.toPNG())
    console.log(JSON.stringify({ scale, target, size: image.getSize() }))
  } finally {
    window.destroy()
    app.quit()
  }
}).catch(error => { console.error(error); app.exit(1) })
