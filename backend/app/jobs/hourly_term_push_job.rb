# frozen_string_literal: true

class HourlyTermPushJob < ApplicationJob
  queue_as :default

  def perform(user_id = nil)
    slot_at = (recurring_run_at || scheduled_at || enqueued_at || Time.current).utc.beginning_of_hour

    users_scope(user_id, slot_at).find_each do |user|
      slot = find_or_select_slot(user, slot_at)
      next unless slot

      slot.devices.where(sent_at: nil).find_each { |device| ScheduledTermPushDeliveryJob.enqueue_device(device) }
    rescue ActiveRecord::RecordNotFound
      # NOTE: The user may have been deleted after the batch was loaded.
    end
  end

  private

  def recurring_run_at
    return unless provider_job_id && self.class.queue_adapter_name == 'solid_queue'

    # NOTE: Solid Queue's scheduled_at records enqueue time for a recurring job.
    SolidQueue::RecurringExecution.where(job_id: provider_job_id).pick(:run_at)
  end

  def users_scope(user_id, slot_at)
    return User.where(id: user_id) if user_id.present?

    users = User.where(notifications_enabled: true, notifications_paused: false)
                .joins(:push_subscriptions).merge(PushSubscription.enabled).distinct
    return users if slot_at == Time.current.utc.beginning_of_hour

    users.where(id: ScheduledTermPush.where(slot_at: slot_at).select(:user_id))
  end

  def find_or_select_slot(user, slot_at)
    user.with_learning_lock do
      next unless user.scheduled_notifications_enabled?

      existing_slot = ScheduledTermPush.find_by(user: user, slot_at: slot_at)
      next existing_slot if existing_slot

      now = Time.current
      next unless slot_at == now.utc.beginning_of_hour && user.notifications_allowed_now?(now)
      next unless interval_elapsed?(user, slot_at)

      create_slot(user, slot_at)
    end
  end

  def interval_elapsed?(user, slot_at)
    last_slot_at = ScheduledTermPush.where(user: user).order(slot_at: :desc).pick(:slot_at)
    last_slot_at.nil? || slot_at >= last_slot_at + user.notification_interval_hours.hours
  end

  def create_slot(user, slot_at)
    return unless user.push_subscriptions.enabled.exists?

    source = random_source_for(user)
    return unless source

    term = ScheduledTermPushQueue.new(source, at: Time.current).next_card
    return unless term

    term.lock!
    subscriptions = user.push_subscriptions.enabled.order(:id).lock.to_a
    return if subscriptions.empty?

    snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'push')
    slot = ScheduledTermPush.create!(
      user: user, term: term, slot_at: slot_at,
      snapshot: snapshot, presentation_id: RecallSnapshot.read(snapshot).presentation_id
    )
    subscriptions.each do |subscription|
      slot.devices.create!(push_subscription: subscription, review_revision: subscription.review_revision)
    end
    slot
  end

  def random_source_for(user)
    sources = user.sources.where(push_enabled: true)
    source_id = sources.where(id: Term.select(:source_id)).ids.sample
    sources.lock.find_by(id: source_id) if source_id
  end
end
