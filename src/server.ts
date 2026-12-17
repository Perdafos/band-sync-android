import { Capacitor, registerPlugin } from '@capacitor/core'

export const BandServer = registerPlugin<{ start(): Promise<void>; discover(): Promise<{ ip?: string }> }>('BandServer')
export const isApp = Capacitor.isNativePlatform()
export const LOCAL = '127.0.0.1:3000'
let address = '' // diisi otomatis oleh Lobby
export const setServer = (value: string) => { address = value }
export const api = (path: string) => (isApp ? `http://${address}${path}` : path)
export const wsUrl = () => isApp ? `ws://${address}/ws`
  : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`
