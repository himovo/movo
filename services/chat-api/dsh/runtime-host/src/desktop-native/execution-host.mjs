import { posix } from 'node:path'

// A local operator supplies a single approved SSH alias. Never enumerate the
// developer's SSH config or accept SSH options, commands or keys over HTTP.
export function approvedTarget(isolationKey, raw = process.env.MOVO_DESKTOP_SSH_TARGET) {
  if (!raw || !isolationKey.startsWith('desktop:')) return undefined
  const { alias, cwd, fingerprint } = JSON.parse(raw)
  if (typeof alias !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(alias) ||
      typeof cwd !== 'string' || !posix.isAbsolute(cwd) || /[\x00-\x1f]/.test(cwd) ||
      typeof fingerprint !== 'string' || !/^SHA256:[a-zA-Z0-9+/]{43}$/.test(fingerprint)) {
    throw new Error('Invalid desktop SSH target')
  }
  return { host: 'ssh-' + alias, cwd, alias, fingerprint }
}

export function executionHostRows(target) {
  if (!target) return []
  return [
    { id: 'exec-host', name: '@deepseek-ai/dsh-exec-host' },
    { id: 'exec-host-ssh', name: '@deepseek-ai/dsh-exec-host-ssh', config: {
      handle: target.host, host: target.alias, hostKeys: [target.fingerprint],
    } },
    { id: 'tool-exec-host', name: '@deepseek-ai/dsh-tool-exec-host', config: { style: 'switch', allowHostSwitch: false } },
  ]
}

export function validateSelection(target, request, presetId) {
  if (!target || presetId !== 'code' || request?.alias !== target.alias || request?.cwd !== target.cwd ||
      request?.fingerprint !== target.fingerprint || request.confirmInstallation !== true) {
    throw new Error('Desktop SSH selection requires confirmation of the configured target')
  }
  return { host: target.host, cwd: target.cwd }
}

export function requireLocalHistory(events) {
  if (events?.some(event => event.type === 'workspace-root/change' && event.data?.host)) {
    throw new Error('Remote history requires fresh execution host authorization')
  }
}

export function resumeSelection(events, target, request, presetId) {
  const selected = events.findLast(event => event.type === 'workspace-root/change')?.data?.host
  if (!selected && request === undefined) return undefined
  const remote = validateSelection(target, request, presetId)
  if (selected?.id !== remote.host || selected.cwd !== remote.cwd) {
    throw new Error('Remote history does not match the approved target')
  }
  return remote
}

export async function bindExecutionHost(ctx, session, remote) {
  const selected = await ctx.toolExecHosts.set(session, remote)
  if (selected?.host !== remote.host || selected.cwd !== remote.cwd) {
    throw new Error('Remote host or canonical directory differs from the approved target')
  }
}
