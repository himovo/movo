import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'

// Never accept a raw event stream or a filesystem path from a client.
export async function readCompletedHistory(storageRoot, key, sessionId, preset) {
  if (!/^dsh-[a-zA-Z0-9_-]{1,160}$/.test(sessionId) || !/^[a-f0-9]{64}$/.test(key)) {
    throw new Error('Invalid predecessor reference')
  }
  const root = resolve(await realpath(storageRoot), key)
  if (await realpath(root) !== root) throw new Error('Invalid predecessor root')
  const candidates = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !(entry.name.startsWith('--') || entry.name === '_no-cwd')) continue
    const file = join(root, entry.name, sessionId, 'session.v4.jsonl')
    if (await lstat(file).then(info => info.isFile(), () => false) && await realpath(file) === file) candidates.push(file)
  }
  if (candidates.length !== 1) throw new Error('Missing or ambiguous predecessor history')
  const text = await readFile(candidates[0], 'utf8')
  const events = decodeJournal(text, sessionId, preset)
  if (preset !== 'askai-desktop-native') return { events }
  const { cwd } = JSON.parse(text.split('\n', 1)[0])
  return { events, cwd: await verifiedNativeWorkspace(storageRoot, cwd) }
}

export async function verifiedNativeWorkspace(storageRoot, cwd) {
  const base = await realpath(storageRoot)
  const directory = await realpath(cwd)
  const suffix = directory.slice(base.length).replaceAll('\\', '/')
  if (!directory.startsWith(base) ||
      !/^\/[a-f0-9]{64}\/desktop-session-workspaces\/[a-zA-Z0-9_-]{1,48}-[a-f0-9]{12}$/.test(suffix)) {
    throw new Error('Invalid native session workspace')
  }
  return directory
}

export function decodeJournal(text, id, preset) {
  const [meta, ...events] = text.trimEnd().split('\n').map(line => JSON.parse(line))
  if (meta.type !== 'session' || meta.id !== id || meta.agentPreset !== preset ||
      events.some((e, i) => e.seq !== i || typeof e.type !== 'string')) throw new Error('Invalid session history')
  const last = events.findLast(e => e.type === 'turn/start' || e.type === 'turn/end')
  if (last && last.type !== 'turn/end') throw new Error('Cannot migrate an unfinished turn')
  return events
}

export function selectCurrentModel(agent, options) {
  const previous = agent.model.current()
  if (previous && (previous.provider !== options.provider || previous.model !== options.model)) {
    agent.model.select({ provider: options.provider, model: options.model })
  }
}
