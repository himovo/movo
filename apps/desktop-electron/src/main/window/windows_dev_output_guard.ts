import type { Writable } from 'node:stream'

/** A detached dev terminal can close its pipe while Electron keeps running. */
export function installWindowsDevOutputGuard(streams: readonly Writable[] = [process.stdout, process.stderr]): () => void {
  if (process.platform !== 'win32') return () => {}
  const onError = (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') throw error
  }
  for (const stream of streams) stream.on('error', onError)
  return () => { for (const stream of streams) stream.off('error', onError) }
}
