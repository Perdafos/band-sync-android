import { Capacitor, registerPlugin } from '@capacitor/core'

export const BandServer = registerPlugin<{ start(): Promise<void>; discover(): Promise<{ ip?: string }> }>('BandServer')
export const isApp = Capacitor.isNativePlatform()
export const LOCAL = '127.0.0.1:3000'
let address = '' // alamat server: "host:port" (http) atau URL lengkap (https://...)
export const setServer = (value: string) => { address = value }
export const normalizeUrl = (v: string) => {
  const t = v.trim().replace(/\/+$/, '')
  return !t || /^https?:\/\//.test(t) ? t : `http://${t}`
}
export const api = (path: string) => (isApp ? normalizeUrl(address) + path : path)
export const wsUrl = () => isApp ? normalizeUrl(address).replace(/^http/, 'ws') + '/ws'
  : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`
export const secret = () => localStorage.getItem('bandKey') ?? ''
