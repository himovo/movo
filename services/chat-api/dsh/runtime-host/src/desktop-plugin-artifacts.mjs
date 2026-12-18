import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { ASKAI_DSH_KERNEL_VERSION } from './host-protocol.mjs'
import { personalSpaceKey } from './personal-space.mjs'

const hash = text => createHash('sha256').update(text).digest('hex')
const artifacts = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'node_modules']
const pending = new Map()

// Keep HOME, journals, credentials and writable Cordis configuration private to each Runtime.
export function desktopArtifactKey({ isolationKey, desktopTenantId, modelProfile: profile }) {
  if (!isolationKey?.startsWith('desktop:') || !profile?.plugins?.length) return
  const owner = personalSpaceKey(desktopTenantId, profile.subjectUserId)
  if (!owner || !profile.gatewayUrl) return
  const gateway = new URL(profile.gatewayUrl)
  return hash(JSON.stringify([1, gateway.origin, gateway.pathname, owner, ASKAI_DSH_KERNEL_VERSION,
    process.platform, process.arch, process.versions.modules, profile.plugins]))
}

async function digest(root, plugins) {
  const checksum = createHash('sha256')
  async function visit(name) {
    const path = join(root, name)
    const info = await lstat(path)
    checksum.update(JSON.stringify([name, info.mode & 0o111]))
    if (info.isDirectory()) {
      for (const child of (await readdir(path)).sort()) await visit(join(name, child))
    } else if (info.isSymbolicLink()) {
      const target = await readlink(path)
      const local = relative(root, resolve(dirname(path), target))
      if (isAbsolute(target) || isAbsolute(local) || local.split(sep)[0] !== 'node_modules') {
        throw new Error('Non-portable plugin link')
      }
      checksum.update(JSON.stringify(target))
    } else if (info.isFile()) {
      checksum.update(hash(await readFile(path)))
    } else throw new Error('Unexpected plugin artifact')
  }
  for (const name of artifacts) await visit(name)
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const names = plugins.map(item => item.name)
  if (JSON.stringify(manifest.dsh?.profile?.bundles) !== JSON.stringify(['@deepseek-ai/dsh-base', ...names]) ||
      Object.keys(manifest.dependencies ?? {}).length !== names.length ||
      names.some(name => !Object.hasOwn(manifest.dependencies, name))) throw new Error('Plugin set mismatch')
  return checksum.digest('hex')
}

async function publish(source, destination, plugins, expected) {
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 })
  const stage = await mkdtemp(destination + '.tmp-')
  try {
    for (const name of artifacts) {
      await cp(join(source, name), join(stage, name), {
        recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE,
      })
    }
    const actual = await digest(stage, plugins)
    if (expected === undefined) await writeFile(join(stage, 'checksum'), actual)
    else if (actual !== expected) throw new Error('Plugin artifact checksum mismatch')
    await rename(stage, destination)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

async function restore(root, body, key, start) {
  const cache = join(root, 'desktop-plugin-artifacts-v1', key)
  const profile = join(root, hash(body.isolationKey), 'host-profile-home', 'profiles', 'askai-host')
  const plugins = body.modelProfile.plugins
  const exists = await lstat(profile).then(() => true, error => {
    if (error.code !== 'ENOENT') throw error
    return false
  })
  if (exists) return start()
  let hit = false
  try {
    const expected = await readFile(join(cache, 'checksum'), 'utf8')
    await publish(cache, profile, plugins, expected)
    hit = true
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('[desktop-plugins] invalid cache', error.code || error.message)
    await rm(cache, { recursive: true, force: true }).catch(() => {})
  }
  console.info('[desktop-plugins]', hit ? 'restored' : 'cold', key.slice(0, 12))
  const runtime = await start()
  if (!hit) {
    try {
      await publish(profile, cache, plugins)
    } catch (error) {
      console.warn('[desktop-plugins] snapshot skipped', error.code || error.message)
    }
  }
  return runtime
}

// Serialize installation, never share a live Runtime across callers.
export async function withDesktopArtifacts(root, body, start) {
  const key = desktopArtifactKey(body)
  if (!key) return start()
  const previous = pending.get(key) ?? Promise.resolve()
  const operation = previous.catch(() => {}).then(() => restore(root, body, key, start))
  pending.set(key, operation)
  try { return await operation } finally {
    if (pending.get(key) === operation) pending.delete(key)
  }
}
