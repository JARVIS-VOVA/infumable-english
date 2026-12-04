# frozen_string_literal: true

class TermPushCadence
  def self.latest_slots(user_ids)
    # NOTE: An attempt counts toward the slot that started it, even when the send crosses a minute boundary.
    PushNotificationDelivery.where(user_id: user_ids, notification_type: 'term_review')
                            .group(:user_id).maximum(Arel.sql("(metadata ->> 'slot_at')::bigint"))
  end

  def self.due?(user, slot_at, last_slot:)
    last_slot.nil? || slot_at >= last_slot.to_i + user.notification_interval_minutes.minutes.to_i
  end
end
