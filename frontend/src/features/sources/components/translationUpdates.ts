type TranslationUpdate = {
  viewerId: number
  sourceId: number
  cards: { id: number; contentVersion: number }[]
}

const channelName = 'source-translation-applied'
const listeners = new Set<(update: TranslationUpdate) => void>()
let channel: BroadcastChannel | undefined

const notify = (update: TranslationUpdate) => listeners.forEach((listener) => listener(update))
const openChannel = () => typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(channelName)

export const publishTranslationUpdate = (update: TranslationUpdate) => {
  notify(update)
  if (channel) {
    channel.postMessage(update)
    return
  }

  const sender = openChannel()
  sender?.postMessage(update)
  sender?.close()
}

export const subscribeToTranslationUpdates = (listener: (update: TranslationUpdate) => void) => {
  if (!listeners.size) {
    channel = openChannel()
    channel?.addEventListener('message', ({ data }: MessageEvent<TranslationUpdate>) => notify(data))
  }
  listeners.add(listener)

  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      channel?.close()
      channel = undefined
    }
  }
}
