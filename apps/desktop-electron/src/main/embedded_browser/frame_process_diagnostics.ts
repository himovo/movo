import type { WebContents } from 'electron'

// Development-only renderer identity evidence. Never log paths, queries,
// page contents, or authentication data.
export function logFrameProcessDiagnostics(contents: WebContents, targetId: string): void {
  if (!process.env.MOVO_DEV_SERVER_URL || contents.isDestroyed()) return
  try {
    console.debug('[embedded-frame-processes]', JSON.stringify({
      targetId,
      frames: contents.mainFrame.framesInSubtree.map(frame => ({
        frameTreeNodeId: frame.frameTreeNodeId,
        parentFrameTreeNodeId: frame.parent?.frameTreeNodeId ?? null,
        processId: frame.processId,
        origin: new URL(frame.url || 'about:blank').origin,
      })),
    }))
  } catch {
    // A frame may be destroyed while the snapshot is being collected.
  }
}
