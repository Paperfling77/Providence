import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { initStore } from './data'
import { startAutoSnapshots } from './history'
import { startAssistantBridge } from './mcp/bridge'
import './index.css'
import './theme'

const root = createRoot(document.getElementById('root')!)

initStore()
  .then((store) => {
    startAssistantBridge(store).catch((e) => console.warn('AI-assistant bridge not started', e))
    return startAutoSnapshots()
  })
  .then(() =>
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  )
  .catch((err) => {
    console.error(err)
    root.render(
      <div style={{ padding: 32, fontFamily: 'system-ui' }}>
        <h1>Providence couldn't open its database</h1>
        <pre style={{ whiteSpace: 'pre-wrap' }}>{String(err?.message ?? err)}</pre>
      </div>,
    )
  })
