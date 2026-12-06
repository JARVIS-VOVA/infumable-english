import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import api from 'src/lib/axios'
import { getCurrentPushSubscription } from 'src/features/notifications/api/pushNotifications'

export const logout = async (expectedUserId: number) => {
  // NOTE: Browser proof identifies the push subscription even after the login cookies expire.
  const subscription = await getCurrentPushSubscription().catch(() => null)
  return api.delete('/api/v1/sessions', { data: { expectedUserId, subscription: subscription?.toJSON() } })
}

export const useLogout = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: logout,
    onError: (error) => {
      if (isAxiosError(error) && [401, 409].includes(error.response?.status ?? 0)) {
        void queryClient.invalidateQueries({ queryKey: ['user'] })
      }
    },
    onSuccess: () => {
      queryClient.clear()
      queryClient.setQueryData(['user'], null)
      queryClient.setQueryData(['session'], { authenticated: false })
    },
  })
}
