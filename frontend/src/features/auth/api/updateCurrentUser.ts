import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from 'src/lib/axios'
import { getApiErrorStatus, isApiAccessError } from 'src/lib/apiError'
import type { AuthUser } from '../types'

type UpdateCurrentUserDTO = {
  expectedUserId?: number;
  user: {
    username?: string;
    notificationsEnabled?: boolean;
    notificationIntervalMinutes?: number;
    notificationAllowedStartHour?: number;
    notificationAllowedEndHour?: number;
    timeZone?: string;
    notificationTranslationEnabled?: boolean;
    learningThreshold?: number;
    translationLanguage?: string | null;
  };
}

const currentUserQuery = { queryKey: ['user'], exact: true }

export const updateCurrentUser = (data: UpdateCurrentUserDTO): Promise<AuthUser> => {
  return api.patch<AuthUser>('/api/v1/current_user', data).then((res) => res.data)
}

export const useUpdateCurrentUser = () => {
  const queryClient = useQueryClient()
  const userQuery = () => queryClient.getQueryCache().find<AuthUser | null>(currentUserQuery)

  return useMutation({
    mutationFn: updateCurrentUser,
    onMutate: () => {
      const query = userQuery()
      return { query, accountId: query?.state.data?.id }
    },
    onSuccess: async (user, { expectedUserId, user: submitted }, started) => {
      const query = started?.query
      const accountId = started?.accountId
      if (!query || user.id !== accountId || (expectedUserId !== undefined && expectedUserId !== accountId)) return

      const matchingUser = () => {
        const cached = query.state.data
        if (userQuery() === query && cached?.id === accountId && !isApiAccessError(query.state.error)) return cached
      }
      if (!matchingUser()) return

      const pendingRead = query.state.fetchStatus !== 'idle'
      if (pendingRead) await queryClient.cancelQueries(currentUserQuery)
      const cached = matchingUser()
      if (!cached) return

      const fields = Object.keys(submitted) as (keyof typeof submitted)[]
      const confirmed = Object.fromEntries(fields.map((field) => [field, user[field]]))
      queryClient.setQueryData<AuthUser>(currentUserQuery.queryKey, { ...cached, ...confirmed })

      // NOTE: A canceled read may have been checking a newly signed-in session.
      if (expectedUserId === undefined || pendingRead) {
        void queryClient.invalidateQueries(currentUserQuery, { cancelRefetch: false })
      }
    },
    onError: (error, { expectedUserId }) => {
      if (expectedUserId !== undefined && getApiErrorStatus(error) === 409) {
        void queryClient.invalidateQueries(currentUserQuery)
      }
    },
  })
}
