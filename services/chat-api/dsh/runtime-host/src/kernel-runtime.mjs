import { approvedTarget, bindExecutionHost, requireLocalHistory, resumeSelection, validateSelection } from './desktop-native/execution-host.mjs'
import { capabilityTools } from './official-host/ptc-registry.mjs'
import { validateHandoffTarget } from './official-host/compaction-config.mjs'
import { selectCurrentModel } from './movo-session-handoff.mjs'
import { executePluginInvocation } from './deferred-plugin-execution.mjs'
import { registerDeferredSkillResources } from './deferred-skill-resources.mjs'
import { registerDeferredTools } from './deferred-plugin-tools.mjs'
import { registerDeferredSkills } from './deferred-plugin-skills.mjs'
import { sideSeed, resetSideControls } from './side-session.mjs'
import { buildForkSeed } from '@deepseek-ai/dsh-session'
import { requireEnterprisePreset, usesEnterpriseHost } from './runtime-placement.mjs'
import { join, resolve } from 'node:path'
import { chmod, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import { setApprovalPolicy } from '@deepseek-ai/dsh-user-approval'

import * as DeterministicModelPlugin from './deterministic-model-plugin.mjs'
import { AskaiModelGatewayAdapter } from './askai-model-gateway-plugin.mjs'
import { EventJournal } from './event-journal.mjs'
import { NativePluginRegistry } from './native-plugin-registry.mjs'
import { ManagedPluginBridge } from './managed-plugin-bridge.mjs'
import { AskaiToolBridge } from './askai-tool-bridge-plugin.mjs'
import { AskaiWebSearchProvider } from './askai-web-search-provider.mjs'
import { hasConfiguredWebSearch } from './web-search-availability.mjs'
import { RuntimeTemporalContext } from './runtime-temporal-context.mjs'
import { RuntimeTurnContext } from './runtime-turn-context.mjs'
import { OfficialDshHostComposition } from './official-host/composition.mjs'
import { globalPluginCapabilities, sessionPluginCapabilities } from './official-host/plugin-capability-snapshot.mjs'
import { compatibleSessionEvents } from './official-host/event-compat.mjs'
import { LiveAssistantStream } from './official-host/live-assistant-stream.mjs'
import { ASKAI_ENTERPRISE_PRESET_ID } from './official-host/overlay.mjs'
import { ASKAI_DESKTOP_NATIVE_PRESET_ID } from './desktop-native/desktop-native-preset.mjs'
import {
  ensureDesktopSessionSandboxDir,
  usesDesktopPermissionGovernance,
} from './desktop-native/session-policy-helper.mjs'
import { currentPermissionPreset, normalizePersistedPreset } from './official-host/api-compat.mjs'
import { OfficialSessionComposer, enterpriseToolNames } from './official-host/session-composer.mjs'
import {
  inheritedEventCount,
  liveSessionEvents,
  sessionCreationLineage,
} from './official-host/session-state.mjs'
import { capabilityToolContracts, modelToolContracts } from './official-host/tool-contract-inventory.mjs'
import { DshWorkspaceService } from './workspace-service.mjs'
import { cancelSessionWork, waitForTurnToSettle } from './session-cancellation.mjs'
import { DesktopApprovalBroker } from './desktop-approval-broker.mjs'
import { CodeApprovalReviewer } from './code-approval-reviewer.mjs'
import { UserQuestionBroker } from './user-question-broker.mjs'
import { codePermissionPolicy } from './code-permission-policy.mjs'
import { registerAskaiSkillProvider } from './askai-skill-provider.mjs'
import { invokeSelectedSkill, resolveSkillTurnContext } from './skill-turn-selection.mjs'
import { SkillInvocationTracker } from './skill-invocation-tracker.mjs'
import { registerSkillResourceTool } from './skill-resource-tool.mjs'
import { validConversationSpaceKey } from './personal-space.mjs'
import { resolvePluginCommand, requireCurrentCommand } from './plugin-command-selection.mjs'
import { installIsolatedExecutionAdmission } from './isolated-execution-admission.mjs'
import { installProductRuntimeExtension } from './product-runtime-extension.mjs'
import { NativePluginWeb } from './native-plugin-web.mjs'
import { migrateLegacyHostStorage } from './plugin-user-home.mjs'
import { NativeCompactionCommand } from './native-compaction-command.mjs'
import { readContextUsage } from './official-host/context-usage.mjs'
import { SharedOperation } from './shared-operation.mjs'

import { recoveredTurn } from './steering/snapshot.mjs'
import { SteeringService } from './steering/service.mjs'

export class KernelRuntime {
  #steering
  #ctx
  #handles = new Map()
  #resuming = new SharedOperation()
  #compactionCommand = new NativeCompactionCommand()
  #journal = new EventJournal()
  #liveAssistantStream = new LiveAssistantStream(this.#journal)
  #plugins
  #deferredResourceDispose
  #deferredSkillDispose
  #deferredToolDispose
  #invokeDeferredTool
  #managedPlugins
  #modelAdapter
  #modelAdapterDispose
  #toolBridge
  #webSearchProvider
  #webSearchDispose
  #temporalContext = new RuntimeTemporalContext()
  #turnContext = new RuntimeTurnContext()
  #agentIdentityDispose
  #composition
  #sessionComposer
  #workspaces
  #desktopApprovals
  #userQuestions
  #skillProviderDispose
  #skillProvider
  #skillResourceToolDispose
  #skillInvocations
  #nativePluginWeb
  #isolationAdmissionDispose
  #productExtension

  constructor({ runtimeId, isolationKey, profileVersion, storageRoot, modelProfile, desktopNative, invokeDeferredTool }) {
    this.#invokeDeferredTool = invokeDeferredTool
    this.runtimeId = runtimeId
    this.isolationKey = isolationKey
    this.profileVersion = profileVersion
    this.desktopNative = desktopNative
    this.sshTarget = usesEnterpriseHost(modelProfile) ? undefined : approvedTarget(isolationKey)
    this.modelProfile = modelProfile === undefined ? undefined : Object.freeze(structuredClone(modelProfile))
    this.#skillInvocations = new SkillInvocationTracker(this.modelProfile?.skillProfile)
    const storageKey = createHash('sha256').update(isolationKey).digest('hex')
    this.storageRoot = resolve(storageRoot, storageKey)
  }

  async start() {
    await mkdir(this.storageRoot, { recursive: true })
    const durableStorageRoot = process.env.MOVO_DSH_PLUGIN_CHILD === '1' &&
      this.modelProfile?.subjectUserId ? process.env.HOME : undefined
    if (durableStorageRoot) await migrateLegacyHostStorage(durableStorageRoot, this.storageRoot)
    this.#composition = new OfficialDshHostComposition({
      storageRoot: this.storageRoot,
      durableStorageRoot,
      webSearchProvider: hasConfiguredWebSearch(this.modelProfile) ? 'askai-enterprise' : undefined,
      plugins: this.modelProfile?.plugins,
      pluginModelName: this.modelProfile?.modelName,
      desktopNative: this.desktopNative,
      desktopCode: this.isolationKey.startsWith('desktop:') && !usesEnterpriseHost(this.modelProfile),
      sshTarget: this.sshTarget,
    })
    const ctx = await this.#composition.start()
    if (this.#composition.unavailablePlugins.length > 0) {
      console.warn('MOVO Runtime omitted incompatible DSH plugins:', this.#composition.unavailablePlugins)
      this.modelProfile = Object.freeze({
        ...this.modelProfile,
        plugins: this.#composition.availablePlugins,
      })
    }
    this.#isolationAdmissionDispose = installIsolatedExecutionAdmission(ctx, {
      bridgeTools: this.modelProfile?.toolProfile?.tools?.filter(tool =>
        !this.modelProfile?.toolProfile?.nativeReplacements?.includes(tool.name)).map(tool => tool.name) ?? [],
    })
    this.#ctx = ctx
    this.#steering = new SteeringService(durableStorageRoot ?? this.storageRoot, ctx, this.#journal,
      id => this.#compactionCommand.isActive(id))
    this.#productExtension = await installProductRuntimeExtension(ctx, {getModelProfile:()=>this.modelProfile,createUserMessage})
    this.#nativePluginWeb = new NativePluginWeb(ctx, this.modelProfile?.plugins)
    this.#managedPlugins = new ManagedPluginBridge(ctx)
    this.#temporalContext.install(ctx)
    this.#turnContext.install(ctx, { visionEnabled: this.modelProfile?.visionEnabled === true })
    this.#agentIdentityDispose = ctx.systemPrompt.section({
      name: 'deployment:agent-identity',
      order: 1,
      text: `Your public assistant name is ${JSON.stringify(this.modelProfile?.agentName || 'MOVO')}. Use this name when asked who you are.`,
    })
    const skillProviderRegistration = registerAskaiSkillProvider(
      ctx, this.modelProfile?.skillProfile, {
        storageRoot: this.storageRoot,
        bundleGatewayUrl: this.modelProfile?.bundleGatewayUrl,
        accessToken: this.modelProfile?.accessToken,
      },
    )
    this.#skillProvider = skillProviderRegistration?.provider
    this.#skillProviderDispose = skillProviderRegistration?.dispose
    this.#skillResourceToolDispose = skillProviderRegistration === undefined
      ? undefined
      : registerSkillResourceTool(ctx, {
          provider: skillProviderRegistration.provider,
          invocations: this.#skillInvocations,
        })
    if (hasConfiguredWebSearch(this.modelProfile)) {
      this.#webSearchProvider = new AskaiWebSearchProvider(ctx, {
        ...this.modelProfile.toolProfile,
        profileVersion: this.profileVersion,
      })
      this.#webSearchDispose = ctx.web.registerSearchProvider(this.#webSearchProvider)
    }
    if (this.modelProfile === undefined) await ctx.plugin(DeterministicModelPlugin)
    else {
      this.#modelAdapter = new AskaiModelGatewayAdapter(this.modelProfile, ctx.get('attachments'))
      this.#modelAdapterDispose = ctx.llm.registerAdapter(['askai-model-gateway'], this.#modelAdapter)
    }
    this.#desktopApprovals = new DesktopApprovalBroker(ctx, {
      excludedTools: enterpriseToolNames(this.modelProfile),
      automaticReviewer: new CodeApprovalReviewer(this.#modelAdapter, this.modelProfile),
    })
    this.#userQuestions = new UserQuestionBroker(ctx)
    if (this.modelProfile?.toolProfile !== undefined) {
      this.#toolBridge = new AskaiToolBridge(ctx, {
        ...this.modelProfile.toolProfile,
        profileVersion: this.profileVersion,
      }, { skillInvocations: this.#skillInvocations })
    }
    const invokeDeferred = this.#invokeDeferredTool && ((plugin, name, args, exec) =>
      this.#invokeDeferredTool(plugin, name, args, {
        signal: exec.signal, operation: exec.operation,
        context: this.deferredInvocationContext(exec.agent),
        modelProfile: this.modelProfile,
      }))
    this.#deferredSkillDispose = registerDeferredSkills(ctx, this.modelProfile?.deferredPlugins, invokeDeferred)
    this.#deferredResourceDispose = registerDeferredSkillResources(ctx, this.modelProfile?.deferredPlugins, invokeDeferred)
    this.#deferredToolDispose = registerDeferredTools(ctx, this.modelProfile?.deferredPlugins, invokeDeferred)
    this.#sessionComposer = new OfficialSessionComposer(ctx, {
      agentOptions: this.#agentOptions(),
      enterpriseTools: enterpriseToolNames(this.modelProfile),
      plugins: this.modelProfile?.plugins,
    })
    this.#workspaces = new DshWorkspaceService(ctx.workspaceRegistry)

    ctx.on('agent/assistant-stream', ({ agent, frame }) => {
      this.#liveAssistantStream.observeFrame(agent.id, frame)
    }, { global: true })
    ctx.on('session/event', (session, event) => {
      this.#steering.gates.get(session.id)?.observe(event)
      this.#liveAssistantStream.observeSessionEvent(session, event)
      const selection = this.#skillInvocations.observe(session.id, event)
      if (selection !== undefined) this.#journal.append(session.id, 'skill/selected', selection)
    }, { global: true })
    ctx.on('agent/status', ({ agent, status }) => {
      this.#journal.append(agent.id, 'agent/status', { status })
    }, { global: true })
    this.#plugins = new NativePluginRegistry(ctx, {
      composed: specifier => this.#composition.inventory().entries
        .some(entry => entry.enabled && entry.moduleName === specifier),
    })
  }

  async proxyPluginUi(pluginId, path, request, response) {
    this.#assertStarted()
    await this.#nativePluginWeb.proxy(pluginId, path, request, response)
  }

  async proxyPluginUiUpgrade(pluginId, request, socket, head) {
    this.#assertStarted()
    await this.#nativePluginWeb.proxyUpgrade(pluginId, request, socket, head)
  }

  async createSession({
    sessionId, cwd, workspaceId, personalConversationKey, presetId = ASKAI_ENTERPRISE_PRESET_ID,
    permissionPreset, approvalReviewer, approvalPolicy, seed, parentSessionId, side, executionHost,
  }) {
    this.#assertStarted()
    if (this.#handles.has(sessionId)) throw new Error(`session already live: ${sessionId}`)
    if (cwd !== undefined && workspaceId !== undefined) throw new Error('session cannot specify both cwd and workspaceId')
    if (usesEnterpriseHost(this.modelProfile)) {
      requireEnterprisePreset(presetId, workspaceId, cwd)
    } else if (personalConversationKey && process.env.MOVO_PERSONAL_SPACE_ROOT && workspaceId === undefined) {
      if (!validConversationSpaceKey(personalConversationKey)) throw new Error('invalid personal conversation key')
      cwd = join(process.env.MOVO_PERSONAL_SPACE_ROOT, 'conversations', personalConversationKey)
      await mkdir(cwd, { recursive: true })
      await chmod(cwd, 0o777)
    }
    const workspace = workspaceId === undefined
      ? undefined
      : (await this.#workspaces.get(workspaceId, { requireAvailable: true })).workspace
    if (presetId === ASKAI_DESKTOP_NATIVE_PRESET_ID && workspace === undefined && cwd === undefined) {
      cwd = await ensureDesktopSessionSandboxDir(this.storageRoot, sessionId)
    }
    const composition = await this.#sessionComposer.prepare(presetId, {
      hasWorkspace: workspace !== undefined || cwd !== undefined,
    })
    requireLocalHistory(seed)
    const remote = executionHost === undefined ? undefined : validateSelection(this.sshTarget, executionHost, presetId)
    const lineage = sessionCreationLineage(seed, parentSessionId)
    const handle = await this.#ctx.agents.create({
      sessionId: SessionId(sessionId),
      meta: {
        ...(workspace === undefined && cwd === undefined ? {} : { cwd: workspace?.path ?? resolve(cwd) }),
        agentPreset: composition.presetId,
        ...(personalConversationKey ? { personalConversationKey } : {}),
        ...lineage.meta,
        ...(side ? { origin: 'side' } : {}),
      },
      ...lineage.options,
      agentOptions: this.#agentOptions(),
      setup: composition.setup,
    })
    this.#handles.set(sessionId, handle)
    try {
      if (side) resetSideControls(this.#ctx, handle.agent, seed)
      if (seed) {
        const target = this.#agentOptions()
        await validateHandoffTarget(this.#ctx, handle.agent, target)
        selectCurrentModel(handle.agent, target)
      }
      if (usesDesktopPermissionGovernance(presetId)) {
        const policy = codePermissionPolicy({ permissionPreset, approvalReviewer, approvalPolicy })
        this.#ctx.permissionPresets.set(handle.agent.session, policy.permissionPreset)
        setApprovalPolicy(handle.agent.session, policy.approvalPolicy)
        this.#desktopApprovals.setReviewer(sessionId, policy.approvalReviewer)
      } else if (permissionPreset !== undefined) this.#ctx.permissionPresets.set(handle.agent.session, permissionPreset)
      if (remote) await bindExecutionHost(this.#ctx, handle.agent.session, remote)
      if (workspace !== undefined) await this.#workspaces.attachSession(workspace.id, sessionId)
      return await this.describeSession(handle.agent)
    } catch (error) {
      this.#handles.delete(sessionId)
      await handle.dispose()
      throw error
    }
  }

  async exportCompletedSeed(sessionId, side) {
    const agent = this.#requireAgent(sessionId)
    if (side === true) return sideSeed(agent.session)
    await agent.whenIdle()
    return structuredClone(liveSessionEvents(agent.session))
  }

  deferredInvocationContext(agent) {
    const key = agent.session.header.personalConversationKey
    const events = liveSessionEvents(agent.session).map(event =>
      event.type === 'working-directory/change' && key
        ? { ...event, data: { ...event.data, cwd: `/job/home/conversations/${key}` } }
        : event)
    return {
      parentSessionId: agent.id,
      seed: events.length ? buildForkSeed(events, events.at(-1).seq) : [],
      personalConversationKey: key,
    }
  }

  async resumeSession(sessionId, cursorFloor = 0, executionHost) {
    if (!Number.isSafeInteger(cursorFloor) || cursorFloor < 0) throw new TypeError('cursor floor must be a nonnegative safe integer')
    const result = await this.#resuming.run(sessionId, () => this.#resumeSession(sessionId, cursorFloor, executionHost))
    this.#journal.ensureCursorFloor(sessionId, cursorFloor)
    return result
  }

  async #resumeSession(sessionId, cursorFloor = 0, executionHost) {
    this.#assertStarted()
    if (!Number.isSafeInteger(cursorFloor) || cursorFloor < 0) throw new TypeError('invalid cursor floor')
    const live = this.#handles.get(sessionId)
    if (live !== undefined) {
      this.#journal.ensureCursorFloor(sessionId, cursorFloor)
      return await this.describeSession(live.agent)
    }
    const persisted = await this.#sessionComposer.persistedIdentity(sessionId)
    const remote = resumeSelection(persisted.events, this.sshTarget, executionHost, persisted.presetId)
    if (usesEnterpriseHost(this.modelProfile)) requireEnterprisePreset(persisted.presetId)
    const composition = await this.#sessionComposer.prepare(persisted.presetId, {
      hasWorkspace: Boolean(persisted.cwd),
    })
    const handle = await this.#ctx.agents.resume({
      resumeSessionId: SessionId(sessionId),
      agentOptions: this.#agentOptions(),
      setup: composition.setup,
    })
    if (remote) {
      try { await bindExecutionHost(this.#ctx, handle.agent.session, remote) }
      catch (error) { await handle.dispose(); throw error }
    }
    let restored
    try { restored = await this.#steering.resume(handle.agent, persisted.events) }
    catch (error) { this.#steering.gates.delete(sessionId); await handle.dispose(); throw error }
    this.#handles.set(sessionId, handle)
    const commands = new Set()
    this.#journal.resetFromEvents(
      sessionId,
      restored.flatMap(event => compatibleSessionEvents(event, commands)),
    )
    this.#journal.ensureCursorFloor(sessionId, cursorFloor)
    this.#journal.append(sessionId, 'agent/status', { status: handle.agent.status })
    return await this.describeSession(handle.agent)
  }

  steering(request, response, sessionId, id, query) {
    return this.#steering.route(request, response, sessionId, id, query, {
      credential:()=>this.#modelAdapter?.config, ctx:this.#ctx, vision:this.modelProfile?.visionEnabled === true, approvals:this.#desktopApprovals,
    })
  }

  async send({ sessionId, steering, mode, content, temporalContext, turnContext, permissionPreset, approvalReviewer, approvalPolicy }) {
    const agent = this.#requireAgent(sessionId)
    if (this.#compactionCommand.isActive(sessionId)) throw new Error('Session has an active compaction command')
    if (this.#compactionCommand.accepts(content)) return this.#compactionCommand.start(this.#ctx, agent)
    if (usesDesktopPermissionGovernance(agent.session?.header?.agentPreset) && (permissionPreset !== undefined || approvalReviewer !== undefined || approvalPolicy !== undefined)) {
      const policy = codePermissionPolicy({ permissionPreset, approvalReviewer, approvalPolicy })
      this.#ctx.permissionPresets.set(agent.session, policy.permissionPreset)
      this.#ctx.approval.setPolicy(agent, policy.approvalPolicy)
      this.#desktopApprovals.setReviewer(sessionId, policy.approvalReviewer)
    }
    if (temporalContext === undefined || temporalContext === null) {
      throw new TypeError('temporalContext is required for every MOVO turn')
    }
    this.#temporalContext.update(sessionId, temporalContext)
    const resolvedTurnContext = resolveSkillTurnContext(this.modelProfile, turnContext)
    const productExecution=resolvedTurnContext.context.product_execution
    delete resolvedTurnContext.context.product_execution
    if(productExecution){
      if(!this.#productExtension?.prepareTurn)throw new Error('Runtime governance extension is unavailable')
      this.#productExtension.prepareTurn(agent,productExecution)
    }
    if (resolvedTurnContext.selectedSkill?.sourceScope === 'plugin') {
      const selected = resolvedTurnContext.selectedSkill
      const current = (await this.#ctx.skills.list({
        scope: scopeOf(agent.ctx),
        ...(agent.session.header.cwd ? { cwd: agent.session.header.cwd } : {}),
      })).find(item => item.name === resolvedTurnContext.skillName)
      if (!current || current.invocation?.userInvocable !== true ||
          current.provider !== selected.provider || current.source !== selected.source) {
        throw new Error('selected plugin Skill is not provided by the authorized plugin in this Session')
      }
    }
    this.#turnContext.update(sessionId, resolvedTurnContext.context)
    this.#modelAdapter?.setKnowledgeMode(sessionId, resolvedTurnContext.context?.knowledge_qa_enabled === true)
    const promptParts = content.map((block, index) => {
      if (block.type === 'text') {
        const text = String(block.data?.text ?? '')
        return { type: 'text', text: index === 0 ? invokeSelectedSkill(resolvedTurnContext.skillName, text) : text }
      }
      if (block.type === 'image') return {
        type: 'image', mediaType: String(block.data?.mediaType ?? ''),
        data: String(block.data?.data ?? ''), name: String(block.data?.name ?? ''),
      }
      throw new Error(`this Runtime Profile does not accept ${block.type} content`)
    })
    const admitted = promptParts.some(block => block.type === 'image')
      ? await this.#ctx.get('attachments').admitPromptContent(promptParts)
      : promptParts
    this.#skillInvocations.expectManual(sessionId, resolvedTurnContext.skillName)
    const message = createUserMessage({
      content: admitted,
      source: { kind: 'user' },
    })
    try {
      if (mode === 'steer') agent.steer(message)
      else this.#steering.dispatch(agent, message, steering)
    } catch (error) {
      this.#skillInvocations.clear(sessionId)
      throw error
    }
    return { accepted: true, messageId: message.id }
  }

  async executePluginCommand(sessionId, selectedId, line) {
    const agent = this.#requireAgent(sessionId)
    const selected = resolvePluginCommand(this.modelProfile, selectedId, line)
    const commands = this.#ctx.get('commands')
    if (!commands) throw new Error('DSH command registry is unavailable')
    requireCurrentCommand(commands, agent, selected)
    await agent.whenIdle()
    const execution = await commands.execute(agent, line, [], AbortSignal.timeout(120_000))
    if (!execution) throw new Error('selected plugin command did not resolve in this Session')
    let idleTimer
    try {
      await Promise.race([
        agent.whenIdle(),
        new Promise((_, reject) => {
          idleTimer = setTimeout(() => reject(new Error('selected plugin command did not become idle')), 120_000)
          idleTimer.unref?.()
        }),
      ])
    } finally {
      clearTimeout(idleTimer)
    }
    return { commandId: execution.commandId, result: execution.result }
  }

  async compact(sessionId) {
    return this.#compactionCommand.start(this.#ctx, this.#requireAgent(sessionId))
  }

  async cancel(sessionId, cause) {
    const agent = this.#requireAgent(sessionId)
    this.#steering.gates.get(sessionId)?.stop()
    await this.#compactionCommand.cancel(sessionId)
    return await cancelSessionWork(this.#ctx, agent, cause)
  }

  async canRetire() {
    const busy = () => [...this.#handles].some(([id, { agent }]) =>
      agent.status !== 'idle' || this.#compactionCommand.isActive(id) ||
      this.pendingApprovals(id).length || this.pendingQuestions(id).length ||
      this.#ctx.jobs.list(agent.id).some(job => ['running', 'stopping'].includes(job.status)))
    if (busy()) return false
    const settled = await Promise.all([...this.#handles.values()].map(({ agent }) => waitForTurnToSettle(agent, 1500)))
    return settled.every(Boolean) && !busy()
  }

  pendingApprovals(sessionId) {
    this.#requireAgent(sessionId)
    return this.#desktopApprovals.list(sessionId)
  }

  decideApproval(sessionId, approvalId, outcome, grantScope) {
    this.#requireAgent(sessionId)
    return this.#desktopApprovals.decide(sessionId, approvalId, outcome, grantScope)
  }

  pendingQuestions(sessionId) {
    this.#requireAgent(sessionId)
    return this.#userQuestions.list(sessionId)
  }

  answerQuestion(sessionId, questionId, answers) {
    this.#requireAgent(sessionId)
    return this.#userQuestions.answer(sessionId, questionId, answers)
  }

  recoveredTurn(sessionId, run) {
    return recoveredTurn(this.#steering.gates.get(sessionId),this.#journal,sessionId,run)
  }

  events(sessionId, afterCursor) {
    this.#requireAgent(sessionId)
    return this.#journal.replay(sessionId, afterCursor)
  }

  headCursor(sessionId) {
    this.#requireAgent(sessionId)
    return this.#journal.head(sessionId)
  }

  subscribeEvents(sessionId, afterCursor, subscriber) {
    this.#requireAgent(sessionId)
    return this.#journal.subscribe(sessionId, afterCursor, subscriber)
  }

  refreshModelCredential(credential) {
    if (this.#modelAdapter === undefined) throw new Error('runtime does not use MOVO Model Gateway')
    this.#modelAdapter.updateCredential(credential)
    this.modelProfile = Object.freeze({ ...this.modelProfile, ...credential })
    this.#skillProvider?.materializer?.updateCredential(credential.accessToken)
    return { refreshed: true }
  }

  refreshToolCredential(credential) {
    if (this.#toolBridge === undefined) throw new Error('runtime does not use MOVO Tool Gateway')
    this.#toolBridge.updateCredential(credential.accessToken)
    this.modelProfile = Object.freeze({
      ...this.modelProfile,
      toolProfile: { ...this.modelProfile.toolProfile, accessToken: credential.accessToken },
    })
    this.#webSearchProvider?.updateCredential(credential.accessToken)
    return { refreshed: true }
  }

  async describeSession(agent) {
    const assembly = await this.#ctx.systemPrompt.assemble(assembleContextFor(agent))
    const workspace = await this.#workspaces.resolveSessionWorkspace(agent.session)
    return {
      sessionId: agent.id,
      status: agent.status,
      profileVersion: this.profileVersion,
      model: { provider: agent.options.provider, model: agent.options.model },
      presetId: normalizePersistedPreset(agent.session.header.agentPreset),
      seedLength: inheritedEventCount(agent.session),
      workspaceId: workspace === undefined ? null : String(workspace.id),
      ...(this.sshTarget ? { executionHost: this.#ctx.toolExecHosts.selectionOf(agent.session) ?? null } : {}),
      workingDirectory: agent.session.header.cwd ?? null,
      permissionPreset: currentPermissionPreset(this.#ctx.permissionPresets, agent.session),
      modelTools: assembly.tools.map(tool => tool.name),
      capabilityTools: capabilityTools(this.#ctx.tools, scopeOf(agent.ctx)).map(tool => tool.name),
    }
  }

  async listWorkspaces() { return await this.#workspaces.list() }
  async createWorkspace(input) { return await this.#workspaces.create(input) }
  async renameWorkspace(workspaceId, input) { return await this.#workspaces.rename(workspaceId, input.title) }
  async deleteWorkspace(workspaceId) { return await this.#workspaces.delete(workspaceId) }

  async describeLiveSession(sessionId) {
    return await this.describeSession(this.#requireAgent(sessionId))
  }

  async contextUsage(sessionId) {
    return readContextUsage(this.#ctx, this.#requireAgent(sessionId), this.#compactionCommand.isActive(sessionId))
  }

  async upgradeContractInventory(sessionId) {
    const agent = this.#requireAgent(sessionId)
    const assembly = await this.#ctx.systemPrompt.assemble(assembleContextFor(agent))
    return {
      modelTools: modelToolContracts(assembly.tools),
      capabilityTools: capabilityToolContracts(capabilityTools(this.#ctx.tools, scopeOf(agent.ctx))),
    }
  }

  async disposeSession(sessionId) {
    const handle = this.#handles.get(sessionId)
    if (handle === undefined) return { disposed: false }
    this.#steering.gates.get(sessionId)?.stop()
    await this.#compactionCommand.cancel(sessionId)
    this.#handles.delete(sessionId)
    this.#temporalContext.remove(sessionId)
    this.#turnContext.remove(sessionId)
    this.#modelAdapter?.clearKnowledgeMode(sessionId)
    this.#desktopApprovals.clearSession(sessionId)
    this.#userQuestions.clearSession(sessionId)
    await handle.agent.whenIdle()
    await handle.dispose()
    this.#steering.gates.delete(sessionId)
    this.#liveAssistantStream.remove(sessionId)
    this.#journal.remove(sessionId)
    return { disposed: true }
  }

  async loadPlugin(specifier) {
    return this.#plugins.load(specifier)
  }

  async probePlugin(specifier) {
    return this.#plugins.probe(specifier)
  }

  async unloadPlugin(specifier) {
    return this.#plugins.unload(specifier)
  }

  async managedPluginList() {
    return {
      ...(await this.#managedPlugins.list()),
      dshVersion: this.#composition.inventory().dshVersion,
      globalTools: this.#ctx.tools.getAll().map(tool => tool.name),
      ...(await globalPluginCapabilities(this.#ctx)),
    }
  }

  async callDeferredTool(sessionId, name, args, signal, operation = "tool", governancePermitId = '') {
    const execute=()=>executePluginInvocation(this.#ctx, this.#requireAgent(sessionId),
      this.modelProfile?.plugins, name, args, signal, operation)
    if(governancePermitId){
      if(!this.#productExtension?.runApproved)throw new Error('Runtime governance extension is unavailable')
      return this.#productExtension.runApproved(governancePermitId,execute)
    }
    return execute()
  }

  async executeGovernedTool(sessionId,name,args,signal,permitId) {
    if(!this.#productExtension?.runApproved)throw new Error('Runtime governance extension is unavailable')
    const agent=this.#requireAgent(sessionId)
    return this.#productExtension.runApproved(permitId,async()=>{
      const deferred=(this.modelProfile?.deferredPlugins??[]).filter(plugin=>plugin.tool_names?.includes(name))
      if(deferred.length===1&&this.#invokeDeferredTool)return this.#invokeDeferredTool(deferred[0],name,args,{
        signal,operation:'tool',context:this.deferredInvocationContext(agent),modelProfile:this.modelProfile,
        governancePermitId:permitId})
      return executePluginInvocation(this.#ctx,agent,this.modelProfile?.plugins,name,args,signal,'tool')
    })
  }

  async managedSessionCapabilities(sessionId) {
    return await sessionPluginCapabilities(this.#ctx, this.#requireAgent(sessionId))
  }
  managedPluginInspect(spec, registry) { return this.#managedPlugins.inspect(spec, registry) }
  managedPluginManifest(name) { return this.#managedPlugins.manifest(name) }
  managedPluginInstall(spec, options) { return this.#managedPlugins.install(spec, options) }
  managedPluginEnable(name, enabled) { return this.#managedPlugins.enable(name, enabled) }
  managedPluginRemove(name) { return this.#managedPlugins.remove(name) }

  pluginInventory() {
    return {
      official: this.#composition.inventory(),
      dynamic: this.#plugins.list(),
    }
  }

  cuaAccessService() {
    this.#assertStarted()
    return this.#ctx.get('cuaAccess')
  }

  hasComputerUseProvider() {
    this.#assertStarted()
    return Boolean(this.#ctx.get('computerUse')?.providerName)
  }

  computerUseProviderName() {
    this.#assertStarted()
    return this.#ctx.get('computerUse')?.providerName ?? null
  }

  isPtcPersistent() {
    this.#assertStarted()
    return this.#ctx.get('ptcRuntime')?.retainsState === true
  }

  async dispose() {
    await this.#resuming.drain()
    this.#deferredToolDispose?.()
    this.#deferredSkillDispose?.()
    this.#deferredResourceDispose?.()
    for (const [sessionId, handle] of [...this.#handles.entries()]) {
      this.#steering.gates.get(sessionId)?.stop()
      await this.#compactionCommand.cancel(sessionId)
      this.#handles.delete(sessionId)
      handle.agent.cancel({ kind: 'disposed' })
      await handle.dispose()
      this.#steering.gates.delete(sessionId)
      this.#liveAssistantStream.remove(sessionId)
    }
    this.#modelAdapterDispose?.()
    this.#desktopApprovals?.dispose()
    this.#userQuestions?.dispose()
    this.#isolationAdmissionDispose?.()
    this.#productExtension?.dispose?.()
    this.#toolBridge?.dispose()
    this.#webSearchDispose?.()
    this.#skillResourceToolDispose?.()
    this.#skillProviderDispose?.()
    this.#temporalContext.dispose()
    this.#turnContext.dispose()
    this.#agentIdentityDispose?.()
    this.#agentIdentityDispose = undefined
    await this.#composition?.dispose()
    this.#ctx = undefined
  }

  #assertStarted() {
    if (this.#ctx === undefined) throw new Error('runtime is not started')
  }

  #agentOptions() {
    if (this.modelProfile === undefined) {
      return { provider: 'askai-deterministic', model: 'deterministic-v1' }
    }
    return {
      provider: 'askai-model-gateway',
      model: this.modelProfile.modelName,
      maxTokens: this.modelProfile.maxOutputTokens || undefined,
    }
  }

  #requireAgent(sessionId) {
    this.#assertStarted()
    const handle = this.#handles.get(sessionId)
    if (handle === undefined) throw new Error(`session is not live: ${sessionId}`)
    return handle.agent
  }
}
