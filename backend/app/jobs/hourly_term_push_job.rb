# frozen_string_literal: true

class HourlyTermPushJob < ApplicationJob
  queue_as :default

  def perform(user_id = nil)
    users_scope(user_id).find_each do |user|
      next unless user.notifications_allowed_now?

      user.push_subscriptions.enabled.find_each do |subscription|
        term = random_term_for(user)
        next unless term

        payload = TermNotificationPayload.for(term)
        PushNotificationSender.new(subscription).call(**payload)
      rescue PushNotificationSender::DeliveryError, ActiveRecord::RecordNotFound => e
        Rails.logger.warn("Failed to send hourly term push to subscription #{subscription.id}: #{e.message}")
      end
    end
  end

  private

  def users_scope(user_id)
    return User.where(id: user_id) if user_id.present?

    User.where(notifications_enabled: true).joins(:push_subscriptions).merge(PushSubscription.enabled).distinct
  end

  def random_term_for(user)
    scope = user.terms.where(learnt: false)
    scope = user.terms unless scope.exists?

    term_id = weighted_term_id(scope)
    term_id && scope.find(term_id)
  end

  def weighted_term_id(scope)
    # Exponential sampling keeps memory usage independent of priority values.
    scope.pluck(:id, :priority).min_by do |_id, priority|
      -Math.log(1.0 - rand) / [priority.to_i, 1].max
    end&.first
  end
end
