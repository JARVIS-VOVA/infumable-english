export const readSession = <T>(key: string): T | undefined => {
  try {
    const stored = window.sessionStorage.getItem(key)
    return stored ? JSON.parse(stored) as T : undefined
  } catch {
    return undefined
  }
}

export const saveSession = <T>(key: string, state: T | null) => {
  try {
    if (state === null) window.sessionStorage.removeItem(key)
    else window.sessionStorage.setItem(key, JSON.stringify(state))
  } catch {
    // NOTE: Browser storage can be unavailable in private mode.
  }
}
