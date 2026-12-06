# frozen_string_literal: true

class RegisterPushSubscription
  class OwnershipMismatch < StandardError; end

  def self.call(user:, attributes:, user_agent:)
    subscription = PushSubscription.find_or_initialize_by(endpoint: attributes[:endpoint])

    subscription.with_lock do
      changing_account = subscription.user_id != user.id
      if subscription.persisted? && !subscription.matches_browser_keys?(attributes[:keys])
        raise OwnershipMismatch, 'Could not verify ownership of this browser subscription'
      end

      if subscription.persisted? && changing_account
        # NOTE: Keep the previous account's history private when this browser changes hands.
        subscription.push_notification_deliveries.update_all(push_subscription_id: nil)
        subscription.device_name = nil
      end

      subscription.assign_attributes(
        user: user, p256dh: attributes.dig(:keys, :p256dh), auth: attributes.dig(:keys, :auth),
        enabled: true, user_agent: user_agent, last_seen_at: Time.current
      )
      subscription.save!
    end

    subscription
  end
end
