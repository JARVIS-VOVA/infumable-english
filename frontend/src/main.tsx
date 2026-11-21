import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AppProviders } from './providers/AppProviders'
import App from 'src/App'
import { refreshExistingPushWorker } from 'src/features/notifications/api/pushNotifications'
import './index.css'

void refreshExistingPushWorker().catch(() => undefined)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AppProviders>
        <App />
      </AppProviders>
    </BrowserRouter>
  </StrictMode>,
)
