import { Capacitor } from '@capacitor/core'

export const isApp = Capacitor.isNativePlatform()
const host = () => localStorage.getItem('serverHost') ?? ''
export const api = (path: string) => (isApp ? `http://${host()}${path}` : path)
export const wsUrl = () => isApp ? `ws://${host()}/ws`
  : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`
export function cleanAddress(value: string) {
  const a = value.replace(/\s/g, '').replace(/^\w+:\/\//, '').split('/')[0]
  return !a || a.includes(':') ? a : `${a}:3000`
}
