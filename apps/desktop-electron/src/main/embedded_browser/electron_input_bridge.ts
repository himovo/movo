type CdpInputParams = Record<string, unknown>

const DARWIN_EDIT_COMMANDS: Record<string, string> = {
  a: 'selectAll',
  c: 'copy',
  x: 'cut',
  v: 'paste',
  z: 'undo',
}

// CDP key events bypass Cocoa's NSResponder key-binding resolver on macOS while
// preserving Chromium's cross-process OOPIF input routing. Supply the native
// editing commands on macOS keydown without mutating DOM selection directly.
export function withPlatformEditingCommand(
  method: string,
  params: CdpInputParams,
  platform: NodeJS.Platform = process.platform,
): CdpInputParams {
  if (
    platform !== 'darwin'
    || method !== 'Input.dispatchKeyEvent'
    || !['keyDown', 'rawKeyDown'].includes(String(params.type))
    || ![4, 12].includes(Number(params.modifiers))
    || (Array.isArray(params.commands) && params.commands.length > 0)
  ) {
    return params
  }
  const key = String(params.key || String(params.code || '').replace(/^Key/, '')).toLowerCase()
  const shifted = Number(params.modifiers) === 12
  const command = shifted ? (key === 'z' ? 'redo' : undefined) : DARWIN_EDIT_COMMANDS[key]
  return command ? { ...params, commands: [command] } : params
}
