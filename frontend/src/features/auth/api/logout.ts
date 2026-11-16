import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from 'src/lib/axios'
import { getCurrentPushSubscription } from 'src/features/notifications/api/pushNotifications'

export const logout = async () => {
  // The server also tracks the browser subscription in the session, so a browser
  // API failure must not prevent signing out.
  const subscription = await getCurrentPushSubscription().catch(() => null)
  return api.delete('/api/v1/sessions', { data: { pushEndpoint: subscription?.endpoint } })
}

export const useLogout = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.clear()
      queryClient.setQueryData(['user'], null)
      queryClient.setQueryData(['session'], { authenticated: false })
    },
  })
}
