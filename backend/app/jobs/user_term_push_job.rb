# frozen_string_literal: true

class UserTermPushJob < ApplicationJob
  queue_as :default

  def perform(user_id, slot_at)
    user = User.find(user_id)
    user.with_learning_lock do
      now = Time.current
      next unless slot_at == now.utc.beginning_of_minute.to_i
      next unless user.notifications_allowed_now?(now) && interval_elapsed?(user, slot_at)

      queue = NotificationTermQueue.new(user)
      term = queue.next_card
      next unless term

      if TermPushCadence.daily_focus_sent_today?(user, now)
        deliver_term_review(user, term, slot_at)
      else
        deliver_daily_focus(user, slot_at)
      end
    end
  rescue ActiveRecord::RecordNotFound
    # NOTE: The account can disappear between enqueueing and execution.
  end

  private

  def deliver_daily_focus(user, slot_at)
    payload = TermNotificationPayload.daily_focus
    deliver_to_subscriptions(user, payload, slot_at)
  end

  def deliver_term_review(user, term, slot_at)
    source = term.source.lock!
    term.lock!
    snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'push')
    user.push_subscriptions.enabled.order(:id).ids.each do |subscription_id|
      subscription = user.push_subscriptions.enabled.lock.find_by(id: subscription_id)
      next unless subscription

      payload = TermNotificationPayload.for(term, snapshot: snapshot, subscription: subscription)
      send_payload(subscription, payload, slot_at)
    end
  end

  def deliver_to_subscriptions(user, payload, slot_at)
    user.push_subscriptions.enabled.order(:id).ids.each do |subscription_id|
      subscription = user.push_subscriptions.enabled.lock.find_by(id: subscription_id)
      next unless subscription

      send_payload(subscription, payload, slot_at)
    end
  end

  def send_payload(subscription, payload, slot_at)
    enriched = payload.merge(metadata: payload.fetch(:metadata) { {} }.merge(slot_at: slot_at))
    PushNotificationSender.new(subscription).call(**enriched)
  rescue PushNotificationSender::DeliveryError
    # NOTE: The sender records the failure before returning control to this worker.
  end

  def interval_elapsed?(user, slot_at)
    last_slot = TermPushCadence.latest_slots([user.id])[user.id]
    TermPushCadence.due?(user, slot_at, last_slot: last_slot)
  end
end
