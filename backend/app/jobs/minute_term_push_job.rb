# frozen_string_literal: true

class MinuteTermPushJob < ApplicationJob
  queue_as :default

  def perform(user_id = nil)
    slot_at = (recurring_run_at || scheduled_at || enqueued_at || Time.current).utc.beginning_of_minute

    return unless slot_at == Time.current.utc.beginning_of_minute

    users_scope(user_id).find_in_batches do |users|
      break unless slot_at == Time.current.utc.beginning_of_minute

      enqueue_due_users(users, slot_at)
    end
  end

  private

  def enqueue_due_users(users, slot_at)
    last_slots = TermPushCadence.latest_slots(users.map(&:id))
    slot_epoch = slot_at.to_i
    users.each do |user|
      now = Time.current
      break unless slot_at == now.utc.beginning_of_minute
      next unless user.user_settings&.notifications_allowed_now?(now)
      next unless TermPushCadence.due?(user, slot_epoch, last_slot: last_slots[user.id])

      UserTermPushJob.perform_later(user.id, slot_epoch)
    end
  end

  def recurring_run_at
    return unless provider_job_id && self.class.queue_adapter_name == 'solid_queue'

    # NOTE: Solid Queue's scheduled_at records enqueue time for a recurring job.
    SolidQueue::RecurringExecution.where(job_id: provider_job_id).pick(:run_at)
  end

  def users_scope(user_id)
    sources = Source.where(id: Term.with_learnt_status(false).select(:source_id))
    users = User.joins(:user_settings).merge(UserSettings.enabled)
                .joins(:push_subscriptions).merge(PushSubscription.enabled)
                .where(id: sources.select(:user_id)).distinct.preload(:user_settings)
    user_id.present? ? users.where(id: user_id) : users
  end
end
