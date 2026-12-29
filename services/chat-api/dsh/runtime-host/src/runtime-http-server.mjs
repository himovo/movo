import { readCompletedHistory } from './movo-session-handoff.mjs'
import { requiresIsolatedRuntime, usesEnterpriseHost } from './runtime-placement.mjs'
import { DEFERRED_PLUGIN_PREFIX, invokeDeferredTool } from './deferred-plugin-tools.mjs'
import { createServer } from 'node:http'

import { validBearerToken, assertSecureHost } from './host-auth.mjs'
import { runtimeHealth } from './host-protocol.mjs'
import { readJson, routeParts, sendJson } from './http-utils.mjs'
import { RuntimeManager } from './runtime-manager.mjs'
import { IsolatedPluginRuntimePool } from './isolated-plugin-runtime.mjs'
import { ContainerPluginRuntimePool } from './container-plugin-runtime.mjs'
import { admitSessionBody } from './session-admission.mjs'
import { handleCuaRuntimeRoute } from './desktop-native/cua-http-routes.mjs'
import { PluginArchiveMaterializer } from './plugin-archive-materializer.mjs'
import { PluginHistoryMaterializer } from './plugin-history-materializer.mjs'
import { proxyPluginUiSocket, rejectUpgrade } from './plugin-ui-websocket.mjs'

export class RuntimeHttpServer {
  #server
  #manager
  #isolated
  #pluginArchives
  #pluginHistory
  #started = false

  constructor({ host = '127.0.0.1', port = 0, storageRoot, authToken = '' }) {
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new TypeError('port must be an integer from 0 to 65535')
    if (authToken && authToken.length < 32) throw new TypeError('authToken must contain at least 32 characters')
    assertSecureHost(host, authToken)
    this.host = host
    this.port = port
    this.authToken = authToken
    this.#isolated = process.env.MOVO_SANDBOX_MANAGER_URL
      ? new ContainerPluginRuntimePool({
          managerUrl: process.env.MOVO_SANDBOX_MANAGER_URL,
          managerToken: process.env.MOVO_SANDBOX_MANAGER_TOKEN,
        })
      : new IsolatedPluginRuntimePool(storageRoot)
    this.#manager = new RuntimeManager({
      storageRoot, idleMs: this.#isolated.idleMs,
      readIdleMs: this.#isolated instanceof ContainerPluginRuntimePool ? () => this.#isolated.idleMs : undefined,
    })
    this.#pluginArchives = new PluginArchiveMaterializer(storageRoot)
    this.#pluginHistory = new PluginHistoryMaterializer(storageRoot)
    this.#server = createServer((request, response) => {
      if (request.url?.startsWith('/v1/sandbox-relay/')) {
        if (typeof this.#isolated.relay !== 'function') {
          sendJson(response, 404, { error: { code: 'not_found' } })
          return
        }
        this.#isolated.relay(request, response).catch(error => {
          if (!response.headersSent) sendJson(response, 502, { error: { code: 'relay_failed', message: String(error) } })
          else response.destroy(error)
        })
        return
      }
      if (!validBearerToken(request.headers.authorization, this.authToken)) {
        response.setHeader('www-authenticate', 'Bearer realm="askai-dsh-runtime"')
        sendJson(response, 401, { error: { code: 'unauthorized', message: 'valid runtime bearer token required' } })
        return
      }
      this.#dispatch(request, response).catch(error => {
        if (response.destroyed || response.writableEnded) return
        if (response.headersSent) { response.destroy(error); return }
        sendJson(response, 400, {
          error: {
            code: 'kernel_request_failed',
            message: error instanceof Error ? error.message : String(error),
          },
        })
      })
    })
    this.#server.on('upgrade', (request, socket, head) => {
      if (!validBearerToken(request.headers.authorization, this.authToken)) {
        rejectUpgrade(socket, 401)
        return
      }
      const match = /^\/v1\/runtimes\/([^/]+)\/plugin-ui\/([^/]+)\/api\/remote\.mux$/.exec(
        new URL(request.url, 'http://runtime-host.local').pathname,
      )
      if (!match) { rejectUpgrade(socket); return }
      const [, runtimeId, pluginId] = match
      const isolated = this.#isolated.get(runtimeId)
      if (isolated) {
        const target = this.#isolated.upgradeTarget(isolated, request.url)
        proxyPluginUiSocket(request, socket, head, target)
        return
      }
      try {
        const runtime = this.#manager.get(runtimeId)
        // The route is already authorized here; the native plugin bridge expects its local path.
        request.url = '/api/remote.mux'
        runtime.proxyPluginUiUpgrade(pluginId, request, socket, head)
          .catch(() => rejectUpgrade(socket))
      } catch { rejectUpgrade(socket) }
    })
  }

  async start() {
    if (this.#started) return this.address()
    await this.#manager.probe()
    await new Promise((resolvePromise, reject) => {
      const onError = error => reject(error)
      this.#server.once('error', onError)
      this.#server.listen(this.port, this.host, () => {
        this.#server.off('error', onError)
        resolvePromise()
      })
    })
    this.#started = true
    return this.address()
  }

  address() {
    const address = this.#server.address()
    if (address === null || typeof address === 'string') throw new Error('DSH Runtime Host is not listening')
    return { host: this.host, port: address.port }
  }

  async stop() {
    if (!this.#started) return
    this.#started = false
    const closed = new Promise(resolvePromise => this.#server.close(() => resolvePromise()))
    await this.#isolated.disposeAll()
    await this.#manager.disposeAll()
    this.#server.closeAllConnections()
    await closed
  }

  async #dispatch(request, response) {
    const { parts, query } = routeParts(request)
    if (request.method === 'GET' && parts.join('/') === 'health') {
      return sendJson(response, 200, runtimeHealth([...this.#manager.inventory(), ...this.#isolated.inventory()]))
    }
    if (request.method === 'POST' && parts.join('/') === 'v1/plugin-archives/materialize') {
      const body = await readJson(request)
      const spec = await this.#pluginArchives.materialize(body)
      return sendJson(response, 200, { spec })
    }
    if (request.method === 'POST' && parts.join('/') === 'v1/runtimes') {
      const body = await readJson(request)
      body.modelProfile = await this.#pluginArchives.prepareProfile(body.modelProfile)
      const needsPersonalRuntime = requiresIsolatedRuntime(body.modelProfile)
      const runtime = needsPersonalRuntime && process.env.MOVO_DSH_PLUGIN_CHILD !== '1'
        ? await this.#isolated.create(body)
        : await this.#manager.create(body, {
          invokeDeferredTool: this.#isolated instanceof ContainerPluginRuntimePool
            ? (plugin, name, args, execution) => invokeDeferredTool(
              this.#isolated, profile => this.#pluginArchives.prepareProfile(profile),
              { ...body, modelProfile: execution.modelProfile }, plugin, name, args, execution,
            )
            : undefined,
        })
      const health = runtimeHealth([])
      return sendJson(response, 201, {
        runtimeId: runtime.runtimeId,
        kernel: health.kernel,
        kernelVersion: health.version,
        profileVersion: runtime.profileVersion,
        isolationKey: runtime.isolationKey,
      })
    }
    if (request.method === 'GET' && parts.join('/') === 'v1/runtimes') {
      const isolationKey = query.get('isolationKey')
      if (isolationKey === null) return sendJson(response, 200, { runtimes: [...this.#manager.inventory(), ...this.#isolated.inventory()] })
      const runtime = this.#manager.findByIsolation(isolationKey) ?? this.#isolated.findByIsolation(isolationKey)
      return sendJson(response, 200, { runtime: runtime === undefined ? null : this.#manager.describe(runtime) })
    }
    if (parts[0] !== 'v1' || parts[1] !== 'runtimes' || parts[2] === undefined) {
      return sendJson(response, 404, { error: { code: 'not_found', message: 'route not found' } })
    }
    const runtimeId = parts[2]
    const isolated = this.#isolated.get(runtimeId)
    if (isolated !== undefined) {
      if (['trusted-session', 'seed-export'].includes(parts[3])) {
        return sendJson(response, 404, { error: { code: 'not_found' } })
      }
      if (request.method === 'DELETE' && parts.length === 3) {
        await this.#isolated.dispose(runtimeId, { purge: query.get('purge') === '1' })
        return sendJson(response, 200, { disposed: true })
      }
      if (request.method === 'POST' && parts[3] === 'sessions' && parts.length === 4) {
        const body = await admitSessionBody(await readJson(request), this.#seedSource())
        return sendJson(response, 201, await this.#isolated.createSession(isolated, body))
      }
      return await this.#isolated.forward(isolated, request, response)
    }
    if (request.method === 'DELETE' && parts.length === 3) {
      await this.#manager.dispose(runtimeId, { purge: query.get('purge') === '1' })
      return sendJson(response, 200, { disposed: true })
    }
    return this.#manager.handle(runtimeId, request,
      runtime => this.#dispatchRuntime(runtime, request, response, parts, query))
  }

  async #dispatchRuntime(runtime, request, response, parts, query) {
    const { runtimeId } = runtime
    if (request.method === 'GET' && parts.length === 4 && parts[3] === 'idle') {
      return sendJson(response, 200, { idle: await runtime.canRetire() })
    }
    if (request.method === 'GET' && parts.length === 3) return sendJson(response, 200, this.#manager.describe(runtime))
    if (request.method === 'POST' && parts[3] === 'plugin-history' && parts[4] === 'hydrate' && parts.length === 5) {
      const body = await readJson(request)
      if (runtime.isolationKey !== `tenant:${body.tenantId}:profile:${body.targetProfileVersion}`) {
        throw new TypeError('plugin history target does not match runtime')
      }
      const result = await this.#pluginHistory.hydrate(body, {
        beforeReplace: sessionId => runtime.disposeSession(sessionId),
      })
      let resumeFailures = 0
      for (const sessionId of result.availableSessionIds) {
        try {
          await runtime.resumeSession(sessionId)
        } catch (error) {
          resumeFailures++
          console.warn('Plugin history session resume failed', { sessionId, error: String(error) })
        }
      }
      return sendJson(response, 200, { ...result, resumeFailures })
    }
    if (parts[3] === 'plugin-ui' && parts[4] && parts.length >= 5) {
      const url = new URL(request.url, 'http://runtime-host.local')
      const prefix = `/v1/runtimes/${runtimeId}/plugin-ui/${parts[4]}`
      const path = `${url.pathname.slice(prefix.length) || '/'}${url.search}`
      return await runtime.proxyPluginUi(parts[4], path, request, response)
    }
    if (process.env.MOVO_DSH_PLUGIN_CHILD === '1' && request.method === 'POST' &&
        parts[3] === 'seed-export' && parts.length === 4) {
      const { sessionId, side } = await readJson(request)
      return sendJson(response, 200, { seed: await runtime.exportCompletedSeed(sessionId, side) })
    }
    if (process.env.MOVO_DSH_PLUGIN_CHILD === '1' && request.method === 'POST' &&
        parts[3] === 'trusted-session' && parts.length === 4) {
      const body = await admitSessionBody(await readJson(request), this.#manager, { trusted: true })
      return sendJson(response, 201, await runtime.createSession(body))
    }
    if (parts[3] === 'cua') {
      return await handleCuaRuntimeRoute(request, response, runtime, parts.slice(4))
    }
    if (parts[3] === 'workspaces') {
      if (request.method === 'GET' && parts.length === 4) {
        return sendJson(response, 200, { workspaces: await runtime.listWorkspaces() })
      }
      if (request.method === 'POST' && parts.length === 4) {
        return sendJson(response, 201, await runtime.createWorkspace(await readJson(request)))
      }
      if (parts[4] !== undefined && request.method === 'PATCH' && parts.length === 5) {
        return sendJson(response, 200, await runtime.renameWorkspace(decodeURIComponent(parts[4]), await readJson(request)))
      }
      if (parts[4] !== undefined && request.method === 'DELETE' && parts.length === 5) {
        return sendJson(response, 200, await runtime.deleteWorkspace(decodeURIComponent(parts[4])))
      }
    }
    if (request.method === 'PUT' && parts[3] === 'model-credential' && parts.length === 4) {
      return sendJson(response, 200, runtime.refreshModelCredential(await readJson(request)))
    }
    if (request.method === 'PUT' && parts[3] === 'tool-credential' && parts.length === 4) {
      return sendJson(response, 200, runtime.refreshToolCredential(await readJson(request)))
    }
    if (request.method === 'POST' && parts[3] === 'sessions' && parts.length === 4) {
      const body = await admitSessionBody(await readJson(request), this.#seedSource())
      return sendJson(response, 201, await runtime.createSession(body))
    }
    if (parts[3] === 'sessions' && parts[4] !== undefined) {
      const sessionId = decodeURIComponent(parts[4])
      if(request.method==='POST'&&parts[5]==='governed-tool'&&parts.length===6){
        const {name,args,permitId}=await readJson(request)
        if(typeof permitId!=='string'||!/^[a-f0-9]{64}$/.test(permitId))throw new Error('Invalid governance permit')
        const controller=new AbortController()
        response.once('close',()=>controller.abort())
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(120_000)])
        return sendJson(response,200,{value:await runtime.executeGovernedTool(sessionId,name,args,signal,permitId)})
      }
      if (request.method === 'POST' && parts[5] === 'deferred-tool' && parts.length === 6 &&
          process.env.MOVO_DSH_PLUGIN_CHILD === '1' && runtime.isolationKey.startsWith(DEFERRED_PLUGIN_PREFIX)) {
        const controller = new AbortController()
        response.once('close', () => controller.abort())
        const { name, args, operation, governancePermitId = '' } = await readJson(request)
        if(governancePermitId&&!/^[a-f0-9]{64}$/.test(governancePermitId))throw new Error('Invalid governance permit')
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)])
        return sendJson(response, 200, { value: await runtime.callDeferredTool(sessionId, name, args, signal, operation, governancePermitId) })
      }
      if (request.method === 'GET' && parts.length === 5) return sendJson(response, 200, await runtime.describeLiveSession(sessionId))
      if (request.method === 'GET' && parts[5] === 'context' && parts.length === 6) {
        return sendJson(response, 200, await runtime.contextUsage(sessionId))
      }
      if (request.method === 'GET' && parts[5] === 'plugin-capabilities' && parts.length === 6) {
        return sendJson(response, 200, await runtime.managedSessionCapabilities(sessionId))
      }
      if (request.method === 'GET' && parts[5] === 'plugin-tool-contracts' && parts.length === 6 &&
          runtime.isolationKey.startsWith('plugin-install-validation:')) {
        const { modelTools } = await runtime.upgradeContractInventory(sessionId)
        return sendJson(response, 200, { tools: modelTools })
      }
      if (request.method === 'POST' && parts[5] === 'resume') {
        const body = await readJson(request)
        return sendJson(response, 200, await runtime.resumeSession(sessionId, body.cursorFloor ?? 0, body.executionHost))
      }
      if (parts[5] === 'steering' && parts.length <= 7) {
        return runtime.steering(request,response,sessionId,parts[6],query)
      }
      if (request.method === 'POST' && parts[5] === 'send') {
        return sendJson(response, 202, await runtime.send({ sessionId, ...await readJson(request) }))
      }
      if (request.method === 'POST' && parts[5] === 'compact' && parts.length === 6) {
        return sendJson(response, 202, await runtime.compact(sessionId))
      }
      if (request.method === 'POST' && parts[5] === 'plugin-command' && parts.length === 6) {
        const body = await readJson(request)
        return sendJson(response, 200, await runtime.executePluginCommand(sessionId, body.selectedId, body.line))
      }
      if (request.method === 'POST' && parts[5] === 'cancel') {
        const body = await readJson(request)
        return sendJson(response, 202, await runtime.cancel(sessionId, body.cause ?? 'cancelled'))
      }
      if (request.method === 'GET' && parts[5] === 'events') {
        // O(1) attach probe for the chat-api turn runner: after a resume the
        // journal is rebuilt by resetFromSession (cursors renumbered from 1),
        // so the durable binding cursor may point inside reimported history.
        // The runner probes the CURRENT head before send and subscribes after
        // it, so only the new turn's events flow live.
        if (query.get('head_only') === '1' || query.get('headOnly') === '1') {
          return sendJson(response, 200, { head: runtime.headCursor(sessionId) })
        }
        const snapshot = query.has('steering_run') && runtime.recoveredTurn?.(sessionId,query.get('steering_run'))
        if (snapshot) return sendJson(response, 200, { events: snapshot, snapshot: true })
        return sendJson(response, 200, { events: runtime.events(sessionId, Number(query.get('after') ?? -1)) })
      }
      if (request.method === 'GET' && parts[5] === 'approvals' && parts.length === 6) {
        return sendJson(response, 200, { approvals: runtime.pendingApprovals(sessionId) })
      }
      if (request.method === 'GET' && parts[5] === 'questions' && parts.length === 6) {
        return sendJson(response, 200, { questions: runtime.pendingQuestions(sessionId) })
      }
      if (request.method === 'POST' && parts[5] === 'questions' && parts[6] !== undefined && parts[7] === 'answer') {
        const body = await readJson(request)
        return sendJson(response, 200, runtime.answerQuestion(
          sessionId, decodeURIComponent(parts[6]), body.answers,
        ))
      }
      if (request.method === 'POST' && parts[5] === 'approvals' && parts[6] !== undefined && parts[7] === 'decision') {
        const body = await readJson(request)
        return sendJson(response, 200, runtime.decideApproval(
          sessionId, decodeURIComponent(parts[6]), body.outcome, body.grantScope ?? 'once',
        ))
      }
      if (request.method === 'GET' && parts[5] === 'event-stream') {
        const writeEvent = event => response.write(`${JSON.stringify(event)}\n`)
        const subscription = runtime.subscribeEvents(sessionId, Number(query.get('after') ?? -1), writeEvent)
        response.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        })
        for (const event of subscription.replay) writeEvent(event)
        const heartbeat = setInterval(() => {
          if (this.#manager.findByIsolation(runtime.isolationKey) !== runtime) {
            clearInterval(heartbeat)
            response.end()
            return
          }
          response.write('\n')
        }, 2_000)
        const cleanup = () => {
          clearInterval(heartbeat)
          subscription.unsubscribe()
        }
        request.once('close', cleanup)
        response.once('close', cleanup)
        return
      }
      if (request.method === 'DELETE' && parts.length === 5) {
        return sendJson(response, 200, await runtime.disposeSession(sessionId))
      }
    }
    if (usesEnterpriseHost(runtime.modelProfile) &&
        ['plugins', 'managed-plugins'].includes(parts[3]) && request.method !== 'GET') {
      return sendJson(response, 403, { error: { code: 'forbidden', message: 'plugin operations require an isolated Runtime' } })
    }
    if (parts[3] === 'plugins') {
      const body = request.method === 'GET' ? {} : await readJson(request)
      if (request.method === 'GET' && parts.length === 4) {
        return sendJson(response, 200, { plugins: runtime.pluginInventory() })
      }
      if (request.method === 'POST' && parts[4] === 'load') return sendJson(response, 200, await runtime.loadPlugin(body.specifier))
      if (request.method === 'POST' && parts[4] === 'probe') return sendJson(response, 200, await runtime.probePlugin(body.specifier))
      if (request.method === 'POST' && parts[4] === 'unload') return sendJson(response, 200, await runtime.unloadPlugin(body.specifier))
    }
    if (parts[3] === 'managed-plugins') {
      if (request.method === 'GET' && parts.length === 4) {
        return sendJson(response, 200, await runtime.managedPluginList())
      }
      const body = await readJson(request)
      if (request.method === 'POST' && parts[4] === 'inspect' && parts.length === 5) {
        return sendJson(response, 200, await runtime.managedPluginInspect(body.spec, body.registry))
      }
      if (request.method === 'POST' && parts[4] === 'manifest' && parts.length === 5) {
        return sendJson(response, 200, await runtime.managedPluginManifest(body.name))
      }
      if (request.method === 'POST' && parts[4] === 'install' && parts.length === 5) {
        return sendJson(response, 200, await runtime.managedPluginInstall(body.spec, body))
      }
      if (request.method === 'POST' && parts[4] === 'enable' && parts.length === 5) {
        return sendJson(response, 200, await runtime.managedPluginEnable(body.name, body.enabled))
      }
      if (request.method === 'POST' && parts[4] === 'remove' && parts.length === 5) {
        return sendJson(response, 200, await runtime.managedPluginRemove(body.name))
      }
    }
    return sendJson(response, 404, { error: { code: 'not_found', message: 'route not found' } })
  }

  #seedSource() {
    return {
      readCompletedHistory: (key, id, preset) => readCompletedHistory(this.#manager.storageRoot, key, id, preset),
      exportCompletedSeed: async (runtimeId, sessionId, side) => this.#isolated.get(runtimeId)
        ? await this.#isolated.exportCompletedSeed(runtimeId, sessionId, side)
        : await this.#manager.exportCompletedSeed(runtimeId, sessionId, side),
    }
  }
}
