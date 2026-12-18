import { BrowserWindow } from 'electron'
import { createServer, type RequestListener, type Server } from 'node:http'
import { WebSocket } from 'ws'
import { CdpBrowserServer } from './cdp_browser_server'
import { EmbeddedBrowserHost } from './embedded_browser_host'
import type { EmbeddedTabSlot } from './tab_slot'

class SmokeCdpClient {
  private nextId = 1
  private readonly pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  readonly events: Array<{ sessionId?: string; method: string; params: Record<string, any> }> = []

  constructor(private readonly ws: WebSocket) {
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw))
      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id)
        if (!entry) return
        this.pending.delete(msg.id)
        if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'))
        else entry.resolve(msg.result)
      } else if (typeof msg.method === 'string') {
        this.events.push(msg)
      }
    })
  }

  call<T = any>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }
}

function listenServer(handler: RequestListener): Promise<{ server: Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler)
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') return reject(new Error('Failed to bind server'))
      resolve({ server, port: addr.port })
    })
  })
}

async function waitFor<T>(fn: () => T | Promise<T>, label: string, timeoutMs = 10_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const val = await fn()
    if (val) return val as NonNullable<T>
    await new Promise((r) => setTimeout(r, 40))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

export async function smokeEmbeddedBrowserCompatibility(): Promise<void> {
  const childServer = await listenServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end([
      '<!doctype html><html><body><script>',
      'window.addEventListener("message", (e) => {',
      '  if (e.data === "open-prompt") {',
      '    const answer = window.prompt("Subframe input?", "init-val");',
      '    parent.postMessage({ kind: "prompt-result", answer }, "*");',
      '  } else if (e.data === "trigger-print") {',
      '    const log = [];',
      '    window.addEventListener("beforeprint", () => log.push("beforeprint"), { once: true });',
      '    window.addEventListener("afterprint", () => log.push("afterprint"), { once: true });',
      '    window.print();',
      '    parent.postMessage({ kind: "print-result", log }, "*");',
      '  }',
      '});',
      'parent.postMessage({ kind: "child-ready", isolated: typeof window.require === "undefined" && typeof window.process === "undefined" }, "*");',
      '</script></body></html>',
    ].join('\n'))
  })

  // Use localhost for iframe vs 127.0.0.1 for parent so Chromium isolates the cross-origin subframe.
  const childUrl = `http://localhost:${childServer.port}/child`
  const parentServer = await listenServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end([
      '<!doctype html><html><head><title>Parent Frame Ready</title></head><body>',
      '<script>',
      'window.__childReady = false; window.__promptAnswer = null; window.__printLog = null;',
      'window.addEventListener("message", (e) => {',
      '  if (e.data?.kind === "child-ready") { window.__childReady = true; window.__childIsolated = e.data.isolated; }',
      '  if (e.data?.kind === "prompt-result") window.__promptAnswer = e.data.answer;',
      '  if (e.data?.kind === "print-result") window.__printLog = e.data.log;',
      '});',
      '</script>',
      `<iframe id="child" src="${childUrl}"></iframe>`,
      '</body></html>',
    ].join('\n'))
  })
  const parentUrl = `http://127.0.0.1:${parentServer.port}/`

  const window = new BrowserWindow({ show: false, width: 1024, height: 768 })
  const host = new EmbeddedBrowserHost(window)
  const cdpServer = new CdpBrowserServer(host)
  await cdpServer.start()
  const sessionId = 'smoke-browser-compat'
  let ws: WebSocket | null = null

  try {
    const first = await host.openPane(sessionId)
    host.closeTab(sessionId, first.activeTabId!)
    const reopened = await host.newTab(sessionId)
    if (!reopened.open || reopened.tabs.length !== 1) throw new Error('Expected one tab after closing the last page')
    const second = await host.newTab(sessionId)
    if (second.tabs.length !== 2 || second.activeTabId === reopened.activeTabId) {
      throw new Error('Explicit new tab must preserve the existing blank page')
    }
    host.closeTab(sessionId, second.activeTabId!)
    await host.openPane(sessionId, parentUrl)
    host.setBounds(sessionId, { x: 0, y: 0, width: 900, height: 700 })

    ws = new WebSocket(cdpServer.sessionWsEndpoint(sessionId))
    await new Promise<void>((resolve, reject) => {
      ws!.once('open', () => resolve())
      ws!.once('error', reject)
    })
    const cdp = new SmokeCdpClient(ws)
    await cdp.call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
    const attached = await waitFor(
      () => cdp.events.find((e) => e.method === 'Target.attachedToTarget'),
      'Target.attachedToTarget',
    )
    const flatSession = String(attached.params.sessionId)
    await cdp.call('Page.enable', {}, flatSession)
    await cdp.call('Runtime.enable', {}, flatSession)

    await waitFor(async () => {
      const res = await cdp.call('Runtime.evaluate', { expression: 'Boolean(window.__childReady && window.__childIsolated)', returnByValue: true }, flatSession)
      return res?.result?.value === true
    }, 'isolated cross-origin iframe ready')

    // 1. Cross-origin iframe prompt() -> CDP Page.javascriptDialogOpening -> handleJavaScriptDialog
    void cdp.call('Runtime.evaluate', { expression: 'window.frames[0].postMessage("open-prompt", "*")' }, flatSession)
    const dialogEvt = await waitFor(
      () => cdp.events.find((e) => e.method === 'Page.javascriptDialogOpening'),
      'subframe Page.javascriptDialogOpening',
    )
    if (dialogEvt.params.type !== 'prompt' || dialogEvt.params.message !== 'Subframe input?') {
      throw new Error(`Unexpected subframe dialog payload: ${JSON.stringify(dialogEvt.params)}`)
    }
    await cdp.call('Page.handleJavaScriptDialog', { accept: true, promptText: 'oopif-ok' }, flatSession)
    const promptAnswer = await waitFor(async () => {
      const res = await cdp.call('Runtime.evaluate', { expression: 'window.__promptAnswer', returnByValue: true }, flatSession)
      return res?.result?.value
    }, 'subframe prompt resolution')
    if (promptAnswer !== 'oopif-ok') throw new Error(`Expected oopif-ok, got ${String(promptAnswer)}`)

    // 2. Cross-origin iframe window.print() non-blocking beforeprint/afterprint
    await cdp.call('Runtime.evaluate', { expression: 'window.frames[0].postMessage("trigger-print", "*")' }, flatSession)
    const printLog = await waitFor(async () => {
      const res = await cdp.call('Runtime.evaluate', { expression: 'window.__printLog', returnByValue: true }, flatSession)
      return res?.result?.value
    }, 'subframe non-blocking print')
    if (JSON.stringify(printLog) !== JSON.stringify(['beforeprint', 'afterprint'])) {
      throw new Error(`Unexpected print lifecycle log: ${JSON.stringify(printLog)}`)
    }

    // 3. Renderer crash aborts in-flight CDP command immediately and recovers on navigation
    const [target] = (await host.listTargets(sessionId)) as EmbeddedTabSlot[]
    const startedAt = Date.now()
    const hung = cdp.call('Runtime.evaluate', { expression: 'new Promise(() => {})', awaitPromise: true }, flatSession)
    setTimeout(() => target.view.webContents.forcefullyCrashRenderer(), 80)
    let crashErr = ''
    try {
      await hung
    } catch (err) {
      crashErr = err instanceof Error ? err.message : String(err)
    }
    if (!/Browser renderer process exited|Inspected target navigated or closed|Target closed/i.test(crashErr)) {
      throw new Error(`Expected immediate crash error, got: "${crashErr}"`)
    }
    if (Date.now() - startedAt > 5_000) {
      throw new Error(`Crash rejection waited too long: ${Date.now() - startedAt}ms`)
    }
    await waitFor(() => host.getState(sessionId).crashed === true, 'crashed state flag')

    await cdp.call('Page.navigate', { url: parentUrl }, flatSession)
    await waitFor(() => host.getState(sessionId).crashed === false && !host.getState(sessionId).loading, 'crash recovery')
  } finally {
    ws?.close()
    await cdpServer.close().catch(() => undefined)
    host.destroy()
    if (!window.isDestroyed()) window.destroy()
    await new Promise<void>((r) => parentServer.server.close(() => r()))
    await new Promise<void>((r) => childServer.server.close(() => r()))
  }
}
