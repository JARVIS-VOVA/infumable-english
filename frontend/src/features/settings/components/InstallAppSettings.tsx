import { useId, useState } from 'react'
import { Button } from 'src/features/shared/components/ui'
import {
  getAppleMobileDevice,
  isAppStandalone,
  promptAppInstallation,
  useAppInstallation,
} from 'src/lib/appInstallation'

const manualInstallInstructions = () => {
  const { userAgent } = navigator

  if (getAppleMobileDevice()) {
    return 'Open this page in Safari, tap Share from the toolbar or Page Menu, then tap More if needed. Choose Add to Home Screen, turn on Open as Web App if shown, and tap Add.'
  }
  if (/Android/.test(userAgent)) {
    return 'In Chrome, open More, choose Install and create shortcut, and tap Install. Your browser menu may also offer Install app or Add to Home screen.'
  }
  if (/Macintosh/.test(userAgent) && /Version\/.*Safari\//.test(userAgent)) {
    return 'In Safari, open the File menu and choose Add to Dock if available.'
  }
  return 'If your browser offers installation, look for an install icon in the address bar or an install option in the browser menu.'
}

export const InstallAppSettings = () => {
  const installation = useAppInstallation()
  const [showInstructions, setShowInstructions] = useState(false)
  const instructionsId = useId()

  if (isAppStandalone() || installation === 'installed') return null

  if (getAppleMobileDevice() && !installation) {
    return (
      <div>
        <Button
          size="sm"
          variant="glass"
          onClick={() => setShowInstructions((shown) => !shown)}
          aria-expanded={showInstructions}
          aria-controls={instructionsId}
        >
          Install as PWA
        </Button>
        <p
          id={instructionsId}
          hidden={!showInstructions}
          className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300"
        >
          {manualInstallInstructions()} Open the app from your Home Screen and return to Settings.
        </p>
      </div>
    )
  }

  const handleInstallAction = () => {
    if (installation) {
      void promptAppInstallation().catch(() => setShowInstructions(true))
    } else {
      setShowInstructions((shown) => !shown)
    }
  }

  return (
    <div>
      <Button
        size="sm"
        variant={installation ? 'primary' : 'glass'}
        onClick={handleInstallAction}
        aria-expanded={installation ? undefined : showInstructions}
        aria-controls={installation ? undefined : instructionsId}
      >
        {installation ? 'Install app' : 'Installation help'}
      </Button>
      <p
        id={instructionsId}
        hidden={!!installation || !showInstructions}
        className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300"
      >
        {manualInstallInstructions()} You can keep learning in this browser.
      </p>
    </div>
  )
}
