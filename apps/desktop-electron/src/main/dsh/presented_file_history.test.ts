import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { DesktopBindingClient } from './desktop_binding_client'
import { DesktopCodeRuntime } from './desktop_code_runtime'
import { DesktopNativeRuntime } from './native_session/desktop_native_runtime'
import { presentedArtifacts } from './presented_artifacts'
import { presentedFileActions } from './presented_file_actions'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')

for (const native of [true, false]) {
  const preset = native ? 'askai-desktop-native' : 'code'
  test(preset + ' artifact history works after restart without a runtime or current profile', async t => {
    const storageRoot = await realpath(await mkdtemp(join(tmpdir(), 'presented-history-')))
    t.after(() => rm(storageRoot, { recursive: true, force: true }))
    const id = native ? 'dsh-native-old' : 'dsh-code-old'
    const isolation = (native ? 'desktop-native:' : 'desktop:') + hash('device:original')
    const profile = join(storageRoot, hash(isolation))
    const cwd = native ? join(storageRoot, hash('predecessor'), 'desktop-session-workspaces',
      id + '-' + hash(id).slice(0, 12)) : join(storageRoot, 'project')
    const dir = join(profile, '--workspace--', id)
    await mkdir(dir, { recursive: true })
    await mkdir(cwd, { recursive: true })
    const file = join(cwd, 'report.txt')
    await writeFile(file, 'original')
    const input = { session_id: id, artifact_id: '142:0', filename: 'report.txt' }
    const event = { nativeType: 'deliverables/presented', nativeSeq: 0, cursor: 142, time: 10,
      data: { files: [{ path: file }] } }
    const [card] = presentedArtifacts(id, event)
    assert.equal(card.local_artifact_id, 'v2:0:0')
    assert.deepEqual(presentedArtifacts(id, { ...event, cursor: 1 }), [card])
    const journal = join(dir, 'session.v4.jsonl')
    const writeJournal = async (cwd: string, inherited: boolean, ...files: string[]) => writeFile(journal, [
      { type: 'session', version: 4, id, agentPreset: preset, cwd, isSeeded: inherited,
        parentSession: inherited ? 'dsh-native-parent' : undefined },
      ...files.map((path, seq) => ({ type: event.nativeType, data: { files: [{ path }] }, seq, time: 10 })),
    ].map(row => JSON.stringify(row)).join('\n'))
    const record = (...files: string[]) => writeJournal(cwd, false, ...files)
    await record(file, join(cwd, 'wrong.txt'))
    let status = 200
    let tree = false
    const client = new DesktopBindingClient(
      { get: () => ({ backend_url: 'http://localhost', user_id: 'user', auth_token: 'test' }) } as any,
      { get: async () => 'device' } as any, async url => {
        assert.equal(String(url), 'http://localhost/api/desktop/dsh/sessions/' + id + '/artifact-binding?device_id=device')
        return Response.json({ code: 0, data: { kernel_session_id: id, preset_id: preset, worktree: tree,
          source_workspace_id: 'source', dsh_workspace_id: 'tree', profile_version: 'original' },
          detail: { code: 'device_mismatch' } }, { status })
      })
    const catalog = {
      require: async (key: string) => { assert.equal(key, 'source'); return { path: cwd } },
      worktree: async (key: string, workspace: string) => {
        assert.equal(key, isolation)
        assert.equal(workspace, 'tree')
        return cwd
      },
    }
    const dep = {} as any
    const runtime = native
      ? new DesktopNativeRuntime({ storageRoot } as any, dep, dep, dep, undefined, client)
      : new DesktopCodeRuntime({ storageRoot } as any, dep, dep, dep, client, undefined, undefined, undefined, undefined, catalog as any)
    const sender = {}
    const caller = { sender } as any
    const dest = join(storageRoot, 'copy.txt')
    let switchAccount = false
    const actions = presentedFileActions({ webContents: sender } as any, runtime,
      async path => { assert.equal(path, file); return '' },
      async name => {
        assert.equal(name, 'report.txt')
        if (switchAccount) (runtime as any).identityEpoch++
        return { canceled: false, filePath: dest }
      })
    await assert.rejects(actions.open({ sender: {} } as any, input), /DENIED/)
    await actions.open(caller, input)
    assert.equal((await actions.text(caller, input)).text, 'original')
    await mkdir(join(profile, 'steering'))
    await writeFile(join(profile, 'steering', hash(JSON.stringify(id)) + '.json'),
      JSON.stringify([{kernel:'g',turn:1,replaces:['A']}]))
    const header = { type:'session',version:4,id,agentPreset:preset,cwd }
    const rows = [
      header, { type:'turn/start',data:{turn:1} },
      { type:'deliverables/presented',seq:1,data:{callId:'A',files:[{path:file}]} },
      { type:'deliverables/presented',seq:2,data:{callId:'B',files:[{path:file}]} },
    ]
    const writeRows = () => writeFile(journal, rows.map(row => JSON.stringify(row)).join('\n'))
    await writeRows()
    const oldFile = {...input, artifact_id:'v2:1:0'}
    assert.equal((await actions.text(caller, oldFile)).text, 'original')
    await writeFile(journal, (await readFile(journal,'utf8')) + '\n' +
      JSON.stringify({type:'user/message',data:{id:'g'}}))
    await assert.rejects(actions.text(caller, oldFile), /unavailable/)
    assert.equal((await actions.text(caller,{...input, artifact_id:'v2:2:0'})).text, 'original')
    await record(file)
    tree = true
    assert.equal((await actions.save(caller, input)).saved, true)
    assert.equal(await readFile(dest, 'utf8'), 'original')
    switchAccount = true
    await assert.rejects(actions.save(caller, input), /DENIED/)
    status = 409
    await assert.rejects(actions.text(caller, input), /DEVICE/)
    status = 403
    await assert.rejects(actions.text(caller, input), /DENIED/)
    status = 200
    if (native) {
      const parent = join(storageRoot, hash('parent'), 'desktop-session-workspaces', 'dsh-native-parent-' + hash('dsh-native-parent').slice(0, 12))
      await mkdir(parent, { recursive: true })
      const parentFile = join(parent, 'report.txt')
      await writeFile(parentFile, 'parent')
      await writeJournal(parent, false, parentFile)
      await assert.rejects(actions.text(caller, input), /DENIED/)
      await writeJournal(parent, true, parentFile)
      assert.equal((await actions.text(caller, input)).text, 'parent')
    }
    await record(file, join(cwd, 'other', 'report.txt'))
    await assert.rejects(actions.open(caller, input), /AMBIGUOUS/)
    await actions.open(caller, { ...input, artifact_id: 'v2:0:0' })
    await assert.rejects(actions.open(caller, { ...input, artifact_id: 'v2:42:0' }), /unavailable/)
    await record(join(cwd, 'missing.txt'))
    await assert.rejects(actions.text(caller, { ...input, filename: 'missing.txt' }), /ENOENT/)
    await record(dest)
    await assert.rejects(actions.text(caller, { ...input, filename: 'copy.txt' }), /escapes/)
    if (process.platform !== 'win32') {
      const link = join(cwd, 'link.txt')
      await symlink(dest, link)
      await record(link)
      await assert.rejects(actions.text(caller, { ...input, filename: 'link.txt' }), /escapes/)
    }
  })
}
