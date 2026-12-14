# frozen_string_literal: true

class UserTermPushJob < ApplicationJob
  queue_as :default

  def perform(user_id, slot_at)
    user = User.find(user_id)
    user.with_learning_lock do
      now = Time.current
      next unless slot_at == now.utc.beginning_of_minute.to_i
      next unless user.notifications_allowed_now?(now) && interval_elapsed?(user, slot_at)

      term = NotificationTermQueue.new(user).next_card
      next unless term

      source = term.source.lock!
      term.lock!
      snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'push')
      user.push_subscriptions.enabled.order(:id).ids.each do |subscription_id|
        subscription = user.push_subscriptions.enabled.lock.find_by(id: subscription_id)
        next unless subscription

        payload = TermNotificationPayload.for(term, snapshot: snapshot, subscription: subscription)
        payload[:metadata] = payload.fetch(:metadata) { {} }.merge(slot_at: slot_at)
        PushNotificationSender.new(subscription).call(**payload)
      rescue PushNotificationSender::DeliveryError
        # NOTE: The sender records the failure before returning control to this worker.
      end
    end
  rescue ActiveRecord::RecordNotFound
    # NOTE: The account can disappear between enqueueing and execution.
  end

  private

  def interval_elapsed?(user, slot_at)
    last_slot = TermPushCadence.latest_slots([user.id])[user.id]
    TermPushCadence.due?(user, slot_at, last_slot: last_slot)
  end
end
