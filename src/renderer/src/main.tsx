import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/globals.css'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { installBrowserShim } from './lib/browserShim'
import { registerPwa } from './lib/pwa'

// Outside Electron (the web app) there is no preload bridge.
if (!window.meshcore) {
  installBrowserShim()
  registerPwa()
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary scope="app">
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
