import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { onlineManager } from '@tanstack/react-query'
import { AppProviders } from './providers/AppProviders'
import App from 'src/App'
import { registerAppServiceWorker } from 'src/features/notifications/api/pushNotifications'
import './index.css'

void registerAppServiceWorker().catch(() => undefined)
onlineManager.setOnline(navigator.onLine)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AppProviders>
        <App />
      </AppProviders>
    </BrowserRouter>
  </StrictMode>,
)
