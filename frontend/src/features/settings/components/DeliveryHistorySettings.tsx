import type { PushNotificationDelivery } from 'src/features/notifications/api/pushNotifications'
import type { PaginationMeta } from 'src/types/pagination'
import { PaginationControls } from 'src/features/shared/components/PaginationControls'
import { formatDeviceDate } from '../utils'
import { RequestState } from 'src/features/shared/components/RequestState'

type Props = {
  deliveries: PushNotificationDelivery[]
  deliveryMeta: PaginationMeta | null
  setDeliveryPage: (page: number) => void
  deliveriesError: unknown
  isLoadingDeliveries: boolean
  refetchDeliveries: () => unknown
}

export const DeliveryHistorySettings = ({ deliveries, deliveryMeta, setDeliveryPage, deliveriesError, isLoadingDeliveries, refetchDeliveries }: Props) => (
  <section className="glass-card p-6 sm:p-8 rounded-3xl space-y-5">
    <h3 className="text-2xl font-black italic uppercase tracking-tighter text-slate-900 dark:text-white">
      Delivery History
    </h3>
    <p className="text-xs font-bold leading-relaxed text-slate-500 dark:text-slate-400">
      Sent means the push provider accepted the notification request. Browsers do not confirm whether the notification was actually displayed on the device.
    </p>

    {isLoadingDeliveries ? <p role="status" className="text-sm text-slate-600 dark:text-slate-400">Loading delivery history…</p> : deliveriesError ? (
      <RequestState isError title="Could not load delivery history" action="Try again" onAction={() => { void refetchDeliveries() }} />
    ) : deliveries.length === 0 ? (
      <div className="rounded-2xl border border-dashed border-slate-200 dark:border-white/10 px-4 py-5 text-sm font-bold text-slate-500 dark:text-slate-400">
        No notification deliveries yet.
      </div>
    ) : (
      <div className="space-y-3">
        {deliveries.map((delivery) => (
          <div key={delivery.id} className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white/50 dark:bg-white/[0.03] px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-black uppercase tracking-wide text-slate-900 dark:text-white">
                {delivery.termPhrase || delivery.title}
              </p>
              <span className={`text-[10px] font-black uppercase tracking-widest ${delivery.status === 'sent' ? 'text-primary-500' : 'text-red-500'}`}>
                {delivery.status}
              </span>
            </div>
            <p className="mt-1 text-xs font-bold text-slate-500 dark:text-slate-400">
              {delivery.deviceName || 'Deleted device'} · {formatDeviceDate(delivery.sentAt)}
            </p>
            {delivery.errorMessage && (
              <p className="mt-1 text-xs font-bold text-red-500">{delivery.errorMessage}</p>
            )}
            {delivery.answer && (
              <p className="mt-1 text-xs">Answer accepted: {reviewAnswerLabel(delivery.answer)}</p>
            )}
            {delivery.lateAnswer && (
              <p className="mt-1 text-xs">Already answered on another device: {reviewAnswerLabel(delivery.lateAnswer)} wasn’t counted.</p>
            )}
            {delivery.dismissedAt && (
              <p className="mt-1 text-xs">Closed by the app · {formatDeviceDate(delivery.dismissedAt)}</p>
            )}
          </div>
        ))}
        {deliveryMeta && (
          <PaginationControls
            currentPage={deliveryMeta.currentPage}
            totalPages={deliveryMeta.totalPages}
            onPageChange={setDeliveryPage}
            className="pt-2"
          />
        )}
      </div>
    )}
  </section>
)

const reviewAnswerLabel = (answer: 'remember' | 'forgot') => answer === 'remember' ? 'Remember' : 'Forgot'
