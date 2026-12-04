# frozen_string_literal: true

class PushRecallFeedbackJob < ApplicationJob
  def perform(delivery_id)
    delivery = PushNotificationDelivery.find_by(id: delivery_id, status: 'sent', notification_type: 'term_review')
    term = delivery&.notifiable
    return unless term.is_a?(Term)

    user = delivery.user
    source = user.sources.find(term.source_id)
    source.with_learning_lock do
      term = source.terms.find(term.id)
      snapshot = RecallSnapshot.read(delivery.metadata['snapshot'])
      next unless term.meaning.present? && snapshot&.matches?(user, source, term.id)

      subscription = user.push_subscriptions.find(delivery.push_subscription_id)
      subscription.with_lock do
        next unless subscription.user_id == user.id && subscription.enabled?

        delivery.reload
        next unless delivery.push_subscription_id == subscription.id && !delivery.metadata['revoked']

        PushNotificationSender.new(subscription).call(**TermNotificationPayload.feedback(term))
      rescue PushNotificationSender::DeliveryError
        # NOTE: The sender already logged this attempt.
      end
    end
  rescue ActiveRecord::RecordNotFound
    nil
  end
end
