import { ipcRenderer } from 'electron'
import type { DesktopSteering, SteeringReceipt } from '../shared/steering'

export function steeringBridge(kind: 'native' | 'code') {
  const channel = 'desktop:dsh-' + kind + '-session-steer'
  return {
    steeringEnabled: (session?: string, run?: string): Promise<boolean> =>
      ipcRenderer.invoke(channel + '-enabled', session, run),
    steer: (session: string, input: DesktopSteering): Promise<SteeringReceipt> =>
      ipcRenderer.invoke(channel, session, input),
  }
}
