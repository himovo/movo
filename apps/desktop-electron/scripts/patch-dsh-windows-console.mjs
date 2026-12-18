import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const SPAWN_OPTIONS_ANCHOR = '\t\tdetached: platform !== "win32"\n'
const HIDDEN_SPAWN_OPTIONS = '\t\tdetached: platform !== "win32",\n\t\twindowsHide: true\n'
const BUILT_IN_HIDDEN_OPTIONS = '\t\tdetached: platform !== "win32",\n\t\twindowsHide: platform === "win32"\n'

/** Apply the Windows desktop console policy to the staged DSH dependency. */
export function patchDshWindowsSubprocess(entry) {
  const source = readFileSync(entry, 'utf8')
  const matches = source.split(SPAWN_OPTIONS_ANCHOR).length - 1
  if (matches === 0) {
    const runners = readdirSync(dirname(entry)).filter(name => /^runner-launch-[\w-]+\.js$/.test(name))
    if (runners.length === 1) {
      const runner = readFileSync(resolve(dirname(entry), runners[0]), 'utf8')
      if (runner.includes(BUILT_IN_HIDDEN_OPTIONS)) return
    }
  }
  if (matches !== 1) {
    throw new Error(
      `Expected one DSH subprocess Windows-console patch anchor, found ${matches}`,
    )
  }
  writeFileSync(entry, source.replace(SPAWN_OPTIONS_ANCHOR, HIDDEN_SPAWN_OPTIONS))
}
