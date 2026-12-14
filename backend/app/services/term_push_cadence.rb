# frozen_string_literal: true

class TermPushCadence
  SCHEDULED_TYPES = %w[term_review daily_focus].freeze

  def self.latest_slots(user_ids)
    # NOTE: An attempt counts toward the slot that started it, even when the send crosses a minute boundary.
    PushNotificationDelivery.where(user_id: user_ids, notification_type: SCHEDULED_TYPES)
                            .group(:user_id).maximum(Arel.sql("(metadata ->> 'slot_at')::bigint"))
  end

  def self.due?(user, slot_at, last_slot:)
    last_slot.nil? || slot_at >= last_slot.to_i + user.notification_interval_minutes.minutes.to_i
  end

  def self.daily_focus_sent_today?(user, now = Time.current)
    tz = user.time_zone.presence || 'UTC'
    day_start = now.in_time_zone(tz).beginning_of_day
    PushNotificationDelivery.where(user_id: user.id, notification_type: 'daily_focus', status: 'sent')
                            .where('sent_at >= ?', day_start.utc)
                            .exists?
  end
end
