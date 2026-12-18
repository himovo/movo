import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { resolve, join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'

const desktopRoot = resolve(import.meta.dirname, '..')
const buildRoot = resolve(desktopRoot, 'build')
const packageRoot = resolve(buildRoot, 'movo-windows-package/services/chat-api/dsh/runtime-host')

if (process.platform !== 'win32') throw new Error('Windows-only DSH console smoke')

if (process.argv.includes('--child')) {
  const { AclSandbox, workspaceWriteSid, tempWriteSid } = await import(pathToFileURL(resolve(
    packageRoot, 'node_modules/@deepseek-ai/dsh-sandbox-windows-acl/lib/index.js',
  )).href)
  const { closeHandleChecked, loadWin32ProcessBindings, spawnCurrentTokenJobProcess, waitForProcessExit } = await import(pathToFileURL(resolve(
    packageRoot, 'node_modules/@deepseek-ai/dsh-win32-process/lib/index.js',
  )).href)
  // The ACL sandbox needs a caller-owned, FullControl workspace. Repository
  // drives can grant only Modify, which is unrelated to console visibility.
  const smokeParent = resolve(tmpdir())
  const root = await mkdtemp(join(smokeParent, 'movo-console-smoke-'))
  const workspace = join(root, 'workspace')
  const temp = join(root, 'temp')
  await mkdir(workspace)
  await mkdir(temp)
  const sandbox = new AclSandbox({
    writableDirs: [workspace], tempDir: temp,
    writeSid: workspaceWriteSid(workspace), tempWriteSid: tempWriteSid(temp),
    mode: 'workspace-write',
  })
  try {
    const api = loadWin32ProcessBindings()
    const ordinary = spawnCurrentTokenJobProcess(api, {
      command: 'cmd.exe', applicationName: resolve(process.env.SystemRoot || 'C:/Windows', 'System32/cmd.exe'),
      args: ['/d', '/c', 'echo', 'ordinary-job-ok'], cwd: workspace, env: process.env,
      stdio: { stdin: 0, stdout: 1, stderr: 2 },
    })
    const ordinaryExit = waitForProcessExit(api, ordinary.process)
    closeHandleChecked(api, ordinary.job, 'ordinary smoke job')
    process.stdout.write(`ordinary Windows Job: exit=${ordinaryExit}\n`)
    if (ordinaryExit !== 0) process.exitCode = 1
    const ordinaryProbePath = join(root, 'ordinary-console.json')
    const ordinaryProbe = spawnCurrentTokenJobProcess(api, {
      command: process.env.MOVO_NODE_EXECUTABLE,
      applicationName: process.env.MOVO_NODE_EXECUTABLE,
      args: [resolve(desktopRoot, 'scripts/probe-console-visibility.cjs'), resolve(packageRoot, 'node_modules/koffi'), ordinaryProbePath],
      cwd: workspace, env: process.env, stdio: { stdin: 0, stdout: 1, stderr: 2 },
    })
    const ordinaryProbeExit = waitForProcessExit(api, ordinaryProbe.process)
    closeHandleChecked(api, ordinaryProbe.job, 'ordinary console probe job')
    const ordinaryVisibility = JSON.parse(await readFile(ordinaryProbePath, 'utf8'))
    process.stdout.write(`ordinary console: exit=${ordinaryProbeExit} ${JSON.stringify(ordinaryVisibility)}\n`)
    if (ordinaryProbeExit !== 0 || ordinaryVisibility.visible) process.exitCode = 1

    await sandbox.init()
    for (const [command, args] of [
      ['cmd.exe', ['/d', '/c', 'echo', 'sandbox-cmd-ok']],
      ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Write-Output sandbox-powershell-ok']],
      ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '& cmd.exe /d /c echo nested-ok']],
    ]) {
      const child = sandbox.spawn({ command, args, cwd: workspace })
      const result = await child.wait()
      process.stdout.write(`${command}: exit=${result.exitCode} stdout=${JSON.stringify(result.stdout.toString())} stderr=${JSON.stringify(result.stderr.toString())}\n`)
      if (result.exitCode !== 0 || !result.stdout.toString().includes('ok')) process.exitCode = 1
    }
    const probe = sandbox.spawn({
      command: process.env.MOVO_NODE_EXECUTABLE || 'node.exe',
      args: [resolve(desktopRoot, 'scripts/probe-console-visibility.cjs'), resolve(packageRoot, 'node_modules/koffi')],
      cwd: workspace,
    })
    const probeResult = await probe.wait()
    if (probeResult.exitCode !== 0) throw new Error(`Console probe failed (${probeResult.exitCode}): ${probeResult.stderr.toString()}`)
    const visibility = JSON.parse(probeResult.stdout.toString())
    process.stdout.write(`restricted console: exit=${probeResult.exitCode} ${JSON.stringify(visibility)}\n`)
    if (probeResult.exitCode !== 0 || visibility.visible) process.exitCode = 1
  } finally {
    sandbox.dispose()
    if (!root.startsWith(`${smokeParent}${sep}movo-console-smoke-`)) throw new Error('Unexpected smoke directory')
    await rm(root, { recursive: true, force: true })
  }
} else {
  const electron = resolve(desktopRoot, 'node_modules/electron/dist/electron.exe')
  const child = spawn(electron, [resolve(import.meta.filename), '--child'], {
    cwd: desktopRoot,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MOVO_NODE_EXECUTABLE: process.execPath },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.pipe(process.stdout)
  child.stderr.pipe(process.stderr)
  const code = await new Promise((done, reject) => {
    child.once('error', reject)
    child.once('exit', done)
  })
  if (code !== 0) process.exitCode = code || 1
}
