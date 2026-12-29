import { coldReplacements } from './steering/deliveries'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readdir, realpath } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { createInterface } from 'node:readline'
import type { DshNativeEvent } from '../../shared/contracts'
import type { DesktopBindingClient } from './desktop_binding_client'
import type { ProjectCatalog } from './project_catalog'
import { resolvePresentedFile } from './presented_file_access'

async function journalPath(root: string, id: string) {
  if (await realpath(root) !== root) throw new Error('ARTIFACT_DENIED')
  const matches: string[] = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !(entry.name.startsWith('--') || entry.name === '_no-cwd')) continue
    const file = join(root, entry.name, id, 'session.v4.jsonl')
    if (await lstat(file).then(s => s.isFile(), () => false) && await realpath(file) === file) matches.push(file)
  }
  if (matches.length !== 1) throw new Error(matches.length ? 'ARTIFACT_AMBIGUOUS' : 'ARTIFACT_MISSING')
  return matches[0]
}

async function readPresentations(path: string, id: string, preset: string, root: string) {
  const replacements = await coldReplacements(root, id)
  let turn = 0
  const stream = createReadStream(path, { encoding: 'utf8' })
  const lines = createInterface({ input: stream, crlfDelay: Infinity })
  const events: DshNativeEvent[] = []
  let cwd = ''
  let inherited = false
  try {
    for await (const line of lines) {
      if (!cwd) {
        const header = JSON.parse(line)
        if (header.type !== 'session' || header.version !== 4 || header.id !== id ||
            header.agentPreset !== preset || !isAbsolute(header.cwd)) throw new Error('ARTIFACT_DENIED')
        cwd = header.cwd
        inherited = header.isSeeded === true && !!header.parentSession
      } else if (line.includes('deliverables/presented') ||
          (replacements.size && (line.includes('turn/start') || line.includes('user/message')))) {
        const row = JSON.parse(line)
        if (row.type === 'turn/start') {
          turn = row.data.turn
          events.push({ nativeType: row.type, cursor: -1, time: row.time, data: row.data })
        } else if (row.type === 'user/message') {
          const record = replacements.get(row.data.id)
          if (record?.turn === turn) events.push({ nativeType: 'movo/steering', cursor: -1,
            time: row.time, data: { phase: 'incorporated', replaces: record.replaces } })
        } else if (row.type === 'deliverables/presented' && Number.isSafeInteger(row.seq) && row.data) {
          events.push({ nativeType: row.type, nativeSeq: row.seq, cursor: -1, time: row.time, data: row.data })
        }
      }
    }
    if (!cwd) throw new Error('ARTIFACT_MISSING')
    return { cwd: await realpath(cwd), events, inherited }
  } finally {
    lines.close()
    stream.destroy()
  }
}

/** Resolve the original session only. Never launch, resume or migrate the runtime. */
export async function historicalPresentedFile(
  storage: string | undefined, client: DesktopBindingClient | undefined, id: string,
  artifact: string, filename: string | undefined, preset: 'code' | 'askai-desktop-native',
  catalog?: ProjectCatalog,
) {
  if (!storage || !client || !/^dsh-(code|native)-[a-zA-Z0-9_-]{1,160}$/.test(id)) throw new Error('ARTIFACT_DENIED')
  if (!artifact.startsWith('v2:') && !filename) throw new Error('ARTIFACT_AMBIGUOUS')
  const { binding, isolation } = await client.artifactBinding(id)
  if (binding.preset_id !== preset || !binding.profile_version) throw new Error('ARTIFACT_DENIED')
  const base = await realpath(storage)
  const root = join(base, createHash('sha256').update(isolation).digest('hex'))
  const { cwd, events, inherited } = await readPresentations(await journalPath(root, id), id, preset, root)
  if (preset === 'code') {
    if (!catalog) throw new Error('ARTIFACT_DENIED')
    const project = binding.worktree
      ? await catalog.worktree(isolation, binding.dsh_workspace_id)
      : (await catalog.require(binding.source_workspace_id)).path
    if (await realpath(project) !== cwd) throw new Error('ARTIFACT_DENIED')
  } else {
    // A profile handoff can retain the predecessor's sandbox.
    const suffix = id.slice(0, 48) + '-' + createHash('sha256').update(id).digest('hex').slice(0, 12)
    if (!inherited && basename(cwd) !== suffix) throw new Error('ARTIFACT_DENIED')
    const location = relative(base, cwd).split(sep).join('/')
    if (!/^[a-f0-9]{64}\/desktop-session-workspaces\/[a-zA-Z0-9_-]{1,48}-[a-f0-9]{12}$/.test(location)) {
      throw new Error('ARTIFACT_DENIED')
    }
  }
  return resolvePresentedFile(cwd, events, artifact, filename)
}
