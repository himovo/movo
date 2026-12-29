import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import type { DesktopSteeringControl } from './control'
import type { DesktopSteering } from '../../../shared/steering'

export function registerSteering(window: BrowserWindow, kind: 'native' | 'code', control: DesktopSteeringControl) {
  const channel = 'desktop:dsh-' + kind + '-session-steer'
  function check(event: IpcMainInvokeEvent) {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame)
      throw new Error('Unauthorized desktop steering caller')
  }
  ipcMain.handle(channel + '-enabled', (event, session?: string, run?: string) => {
    check(event)
    return control.available(session, run)
  })
  ipcMain.handle(channel, (event, session: string, input: DesktopSteering) => {
    check(event)
    return control.execute(session, input)
  })
  return () => {
    ipcMain.removeHandler(channel)
    ipcMain.removeHandler(channel + '-enabled')
  }
}
