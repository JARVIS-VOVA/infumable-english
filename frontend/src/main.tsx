import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AppProviders } from './providers/AppProviders'
import App from 'src/App'
import { registerAppServiceWorker } from 'src/features/notifications/api/pushNotifications'
import { installReconnectReload } from 'src/lib/connection'
import './index.css'

const retryConnection = installReconnectReload()
void registerAppServiceWorker().catch(() => undefined)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AppProviders>
        <App retryConnection={retryConnection} />
      </AppProviders>
    </BrowserRouter>
  </StrictMode>,
)
