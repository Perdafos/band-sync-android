import { createRoot } from 'react-dom/client'
import App from './Lobby'
import './index.css'
import { isApp } from './server'
createRoot(document.getElementById('root')!).render(<App />)
if (!isApp && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
