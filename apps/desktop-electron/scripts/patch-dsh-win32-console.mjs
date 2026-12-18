import { readFileSync, writeFileSync } from 'node:fs'

const STARTUP_INFO = '\t\t\tdwFlags: 256,\n'
// STARTF_USESTDHANDLES (0x100) | STARTF_USESHOWWINDOW (0x1), with SW_HIDE (0).
const HIDDEN_STARTUP_INFO = '\t\t\tdwFlags: 257,\n\t\t\twShowWindow: 0,\n'

/** Hide background command consoles without using CREATE_NO_WINDOW, which breaks restricted tokens. */
export function patchDshWin32Console(entry) {
  const source = readFileSync(entry, 'utf8')
  const unpatched = source.split(STARTUP_INFO).length - 1
  const patched = source.split(HIDDEN_STARTUP_INFO).length - 1
  if (unpatched === 0 && patched === 2) return
  if (unpatched !== 2 || patched !== 0) {
    throw new Error(`Expected two DSH Win32 STARTUPINFO sites, found ${unpatched} unpatched and ${patched} patched`)
  }
  writeFileSync(entry, source.replaceAll(STARTUP_INFO, HIDDEN_STARTUP_INFO))
}
