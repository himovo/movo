interface ThemeContents {
  on(event: 'did-finish-load', listener: () => void): unknown
  removeListener(event: 'did-finish-load', listener: () => void): unknown
  insertCSS(css: string, options: { cssOrigin: 'user' }): Promise<string>
  isDestroyed(): boolean
}

/** Keep the Windows-only renderer patch outside the pinned MOVO web bundle. */
export function installWindowsDesktopTheme(
  contents: ThemeContents,
  css: string,
  platform = process.platform,
): () => void {
  if (platform !== 'win32') return () => {}

  const apply = () => {
    if (contents.isDestroyed()) return
    void contents.insertCSS(css, { cssOrigin: 'user' }).catch(error => {
      console.error('[desktop] Windows theme injection failed', error)
    })
  }
  contents.on('did-finish-load', apply)
  return () => contents.removeListener('did-finish-load', apply)
}
