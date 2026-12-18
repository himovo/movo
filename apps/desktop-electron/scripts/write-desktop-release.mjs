import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveMovoSource } from './movo-source.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const source = resolveMovoSource()
const git = (...args) => execFileSync('git', args, { cwd: source, encoding: 'utf8' }).trim()
let sourceVersion = ''
try { sourceVersion = git('describe', '--tags', '--exact-match') } catch { /* Untagged source. */ }
const release = {
  desktop_version: JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version,
  update_base_url: (process.env.MOVO_UPDATE_BASE_URL || '').replace(/\/+$/, ''),
  built_at: new Date().toISOString(),
  source_revision: git('rev-parse', 'HEAD'),
  source_version: sourceVersion,
}
mkdirSync(resolve(root, 'build'), { recursive: true })
writeFileSync(resolve(root, 'build/desktop-release.json'), `${JSON.stringify(release)}\n`)
