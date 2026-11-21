# frozen_string_literal: true

class PushRecallFeedbackJob < ApplicationJob
  retry_on PushNotificationSender::DeliveryError, wait: 1.minute, attempts: 4, jitter: 0

  def perform(review_id, subscription_id, review_revision)
    review = ScheduledTermPush.find_by(id: review_id)
    term = review&.term
    return unless term

    user = User.find(review.user_id)
    source = user.sources.find(term.source_id)
    error = source.with_learning_lock do
      term = source.terms.find(term.id)
      snapshot = RecallSnapshot.read(review.snapshot)
      next unless term.meaning.present? && snapshot&.current?(source, term)

      subscription = user.push_subscriptions.find(subscription_id)
      subscription.with_lock do
        next unless subscription.review_revision == review_revision

        PushNotificationSender.new(subscription).call(**TermNotificationPayload.feedback(term))
        nil
      rescue PushNotificationSender::DeliveryError => e
        # NOTE: Commit the failed delivery and device health before Active Job handles the retry.
        e
      end
    end
    raise error if error
  rescue ActiveRecord::RecordNotFound
    nil
  end
end
