import { ipcMain, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'

type MenuName = 'file' | 'edit' | 'view'

export function registerWindowsTitlebarMenu(window: BrowserWindow, showAbout?: () => void, aboutLabel = 'About MOVO'): void {
  if (process.platform !== 'win32') return

  const sendAction = (action: 'new-chat' | 'add-project' | 'toggle-sidebar') => {
    if (!window.isDestroyed()) window.webContents.send('desktop:window-menu-action', action)
  }
  const templates: Record<MenuName, MenuItemConstructorOptions[]> = {
    file: [
      { label: '新建对话', accelerator: 'Ctrl+N', click: () => sendAction('new-chat') },
      { label: '添加项目', click: () => sendAction('add-project') },
      { type: 'separator' },
      { role: 'close', label: '关闭窗口' },
    ],
    edit: [
      { role: 'undo', label: '撤销' },
      { role: 'redo', label: '重做' },
      { type: 'separator' },
      { role: 'cut', label: '剪切' },
      { role: 'copy', label: '复制' },
      { role: 'paste', label: '粘贴' },
      { role: 'selectAll', label: '全选' },
    ],
    view: [
      { label: '收起或展开侧栏', accelerator: 'Ctrl+Shift+B', click: () => sendAction('toggle-sidebar') },
      { type: 'separator' },
      { role: 'reload', label: '重新加载' },
      { role: 'resetZoom', label: '实际大小' },
      { role: 'zoomIn', label: '放大' },
      { role: 'zoomOut', label: '缩小' },
      { role: 'togglefullscreen', label: '全屏' },
      { type: 'separator' },
      { label: aboutLabel, click: showAbout },
    ],
  }

  ipcMain.handle('desktop:window-menu-open', (event, name: MenuName, point: { x: number; y: number }) => {
    if (event.sender !== window.webContents || !Object.hasOwn(templates, name)) return
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return
    Menu.buildFromTemplate(templates[name]).popup({
      window,
      x: Math.max(0, Math.round(point.x)),
      y: Math.max(0, Math.round(point.y)),
    })
  })

  ipcMain.handle('desktop:window-titlebar-theme', (event, dark: boolean) => {
    if (event.sender !== window.webContents || typeof dark !== 'boolean') return
    window.setTitleBarOverlay({
      color: dark ? '#0b1220' : '#f8fafc',
      symbolColor: dark ? '#cbd5e1' : '#475569',
      height: 40,
    })
  })
}
