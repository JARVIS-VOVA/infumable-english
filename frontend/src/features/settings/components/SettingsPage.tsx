import { useUser } from 'src/features/auth/api/getUser'
import { BaseLayout } from 'src/features/shared/components/BaseLayout'
import { usePushSettings } from '../hooks/usePushSettings'
import { ProfileSettings } from './ProfileSettings'
import { UserSessionsSettings } from './UserSessionsSettings'
import { LearningSettings } from './LearningSettings'
import { NotificationScheduleSettings } from './NotificationScheduleSettings'
import { PushDevicesSettings } from './PushDevicesSettings'
import { DeliveryHistorySettings } from './DeliveryHistorySettings'
import { AppearanceSettings } from './AppearanceSettings'
import { TranslationLanguageSettings } from './TranslationLanguageSettings'
import { TranslationProviderSettings } from './TranslationProviderSettings'
import type { AuthUser } from 'src/features/auth/types'

const SettingsContent = ({ user }: { user: AuthUser }) => {
  const pushSettings = usePushSettings(user.id)

  return (
    <div className="max-w-2xl space-y-6">
      <ProfileSettings user={user} />
      <UserSessionsSettings userId={user.id} />
      <LearningSettings user={user} />
      <NotificationScheduleSettings user={user} />
      <PushDevicesSettings settings={pushSettings} />
      <DeliveryHistorySettings {...pushSettings} />
      <TranslationLanguageSettings user={user} />
      <TranslationProviderSettings userId={user.id} />
      <AppearanceSettings />
    </div>
  )
}

const SettingsPage = () => {
  const { data: user, isLoading } = useUser()

  return (
    <BaseLayout title="Settings" isLoading={isLoading}>
      {user && <SettingsContent key={user.id} user={user} />}
    </BaseLayout>
  )
}

export default SettingsPage
