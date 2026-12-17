import { cpSync, readFileSync, writeFileSync } from 'node:fs'
const file = 'android/app/src/main/AndroidManifest.xml'
const perms = ['RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS', 'WAKE_LOCK']
  .map((p) => `    <uses-permission android:name="android.permission.${p}" />\n`).join('')
let xml = readFileSync(file, 'utf8').replace('</manifest>', `${perms}</manifest>`)
if (!xml.includes('usesCleartextTraffic'))
  xml = xml.replace('<application', '<application android:usesCleartextTraffic="true"')
writeFileSync(file, xml)

// Pasang server bawaan (Java) ke proyek Android yang baru dibuat
cpSync('native', 'android/app/src/main/java/id/bandsync/app', { recursive: true })
