# frozen_string_literal: true

class ScheduledTermPushDeliveryJob < ApplicationJob
  RETRY_DELAY = 1.minute
  MAX_ATTEMPTS = 4

  queue_as :default

  discard_on ActiveRecord::RecordNotFound

  def self.enqueue_device(device)
    return if device.attempts_count.positive? && device.next_attempt_at.nil?

    set(wait_until: device.next_attempt_at).perform_later(device.id)
  end

  def perform(device_id)
    device = ScheduledTermPushDevice.find(device_id)
    slot = ScheduledTermPush.find(device.scheduled_term_push_id)
    return unless attempt_allowed?(device)

    user = User.find(slot.user_id)
    error = user.with_learning_lock do
      next unless user.scheduled_notifications_enabled? && attempt_allowed?(device.reload)

      deliver_if_current(slot, device, user)
    end

    return unless error
    return self.class.enqueue_device(device) if device.next_attempt_at

    raise error
  end

  private

  def attempt_allowed?(device)
    return false if device.sent_at || device.attempts_count >= MAX_ATTEMPTS
    return true if device.attempts_count.zero?

    device.next_attempt_at && Time.current >= device.next_attempt_at
  end

  def deliver_if_current(slot, device, user)
    source_id = Term.where(id: slot.term_id).pick(:source_id)
    return unless source_id

    source = user.sources.lock.find_by(id: source_id, push_enabled: true)
    return unless source

    term = source.terms.lock.find_by(id: slot.term_id)
    return unless term && current_snapshot?(slot, user, source, term)

    subscription = user.push_subscriptions.enabled.lock.find_by(
      id: device.push_subscription_id, review_revision: device.review_revision
    )
    return unless subscription

    deliver(slot, device, term, subscription)
  end

  def current_snapshot?(slot, user, source, term)
    snapshot = RecallSnapshot.read(slot.snapshot)
    snapshot&.matches?(user, source, term.id) && snapshot.current?(source, term)
  end

  def deliver(slot, device, term, subscription)
    payload = TermNotificationPayload.for(term, snapshot: slot.snapshot, subscription: subscription)
    return unless PushNotificationSender.new(subscription).call(**payload)

    sent_at = Time.current
    device.update!(sent_at: sent_at, attempts_count: device.attempts_count + 1, next_attempt_at: nil)
    term.update!(last_notified_at: sent_at)
    nil
  rescue PushNotificationSender::DeliveryError => e
    # NOTE: Commit the attempt and device health before enqueueing the retry.
    attempts_count = device.attempts_count + 1
    next_attempt_at = Time.current + RETRY_DELAY if attempts_count < MAX_ATTEMPTS
    device.update!(attempts_count: attempts_count, next_attempt_at: next_attempt_at)
    e
  end
end
