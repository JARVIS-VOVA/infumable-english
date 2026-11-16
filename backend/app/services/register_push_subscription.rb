# frozen_string_literal: true

class RegisterPushSubscription
  class OwnershipMismatch < StandardError; end

  def self.call(user:, attributes:, user_agent:)
    subscription = PushSubscription.find_or_initialize_by(endpoint: attributes[:endpoint])

    subscription.with_lock do
      if subscription.persisted? && subscription.user_id != user.id
        unless matching_keys?(subscription, attributes[:keys])
          raise OwnershipMismatch, 'Could not verify ownership of this browser subscription'
        end

        # Keep the previous account's history private when this browser changes hands.
        subscription.push_notification_deliveries.update_all(push_subscription_id: nil)
        subscription.assign_attributes(
          device_name: nil, failure_count: 0, last_delivery_status: nil,
          last_delivery_error: nil, last_delivery_at: nil,
          last_successful_delivery_at: nil, last_failed_delivery_at: nil
        )
      end

      subscription.assign_attributes(
        user: user, p256dh: attributes.dig(:keys, :p256dh), auth: attributes.dig(:keys, :auth),
        enabled: true, user_agent: user_agent, last_seen_at: Time.current
      )
      subscription.save!
    end

    subscription
  end

  def self.matching_keys?(subscription, keys)
    ActiveSupport::SecurityUtils.secure_compare(subscription.p256dh, keys&.[](:p256dh).to_s) &&
      ActiveSupport::SecurityUtils.secure_compare(subscription.auth, keys&.[](:auth).to_s)
  end
  private_class_method :matching_keys?
end
