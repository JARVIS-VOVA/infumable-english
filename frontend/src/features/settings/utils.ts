import { getAppleMobileDevice } from 'src/lib/appInstallation'

export const formatDeviceDate = (value: string) => {
  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return 'Unknown'
  }

  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

export const getCurrentBrowserDeviceName = () => {
  if (typeof navigator === 'undefined') {
    return 'This browser'
  }

  const userAgent = navigator.userAgent
  const browserName = (() => {
    if (/Edg\//.test(userAgent)) {
      return 'Edge'
    }

    if (/CriOS\//.test(userAgent) || /Chrome\//.test(userAgent)) {
      return 'Chrome'
    }

    if (/FxiOS\//.test(userAgent) || /Firefox\//.test(userAgent)) {
      return 'Firefox'
    }

    if (/Version\/.+Safari\//.test(userAgent) || /Safari\//.test(userAgent)) {
      return 'Safari'
    }

    return 'This browser'
  })()

  const platformName = (() => {
    const appleDevice = getAppleMobileDevice()
    if (appleDevice) return appleDevice

    if (/Android/.test(userAgent)) {
      return 'Android'
    }

    if (/Macintosh|Mac OS X/.test(userAgent)) {
      return 'macOS'
    }

    if (/Windows/.test(userAgent)) {
      return 'Windows'
    }

    if (/Linux/.test(userAgent)) {
      return 'Linux'
    }

    return null
  })()

  return platformName ? `${browserName} on ${platformName}` : browserName
}
