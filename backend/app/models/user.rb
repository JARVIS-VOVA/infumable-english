# frozen_string_literal: true

class User < ApplicationRecord
  NOTIFICATION_INTERVAL_HOURS = [1, 2, 4, 8, 24].freeze

  devise :database_authenticatable, :registerable, :rememberable, :validatable,
         :trackable

  has_many :sources, dependent: :destroy
  has_many :text_import_previews
  has_many :terms, through: :sources
  has_many :push_subscriptions, dependent: :destroy
  has_many :push_notification_deliveries, dependent: :destroy
  has_many :translation_provider_keys, dependent: :delete_all

  normalizes :username, with: ->(username) { username&.strip }

  validates :username, presence: true,
                       allow_blank: false,
                       uniqueness: { case_sensitive: false }
  validates :notification_allowed_start_hour, :notification_allowed_end_hour,
            numericality: { only_integer: true, greater_than_or_equal_to: 0, less_than_or_equal_to: 23 }
  validates :notification_time_zone, presence: true
  validates :notification_interval_hours, numericality: { only_integer: true },
            inclusion: { in: NOTIFICATION_INTERVAL_HOURS }
  validates :notifications_enabled, :notifications_paused, inclusion: { in: [true, false] }
  validate :notification_time_zone_exists

  def with_learning_lock
    # NOTE: Serialize learning writes while allowing foreign-key checks on the account.
    with_lock('FOR NO KEY UPDATE') { yield }
  end

  def scheduled_notifications_enabled?
    notifications_enabled? && !notifications_paused?
  end

  def notifications_allowed_now?(time = Time.current)
    return false unless scheduled_notifications_enabled?

    local_hour = time.in_time_zone(notification_time_zone).hour

    if notification_allowed_start_hour < notification_allowed_end_hour
      local_hour >= notification_allowed_start_hour && local_hour < notification_allowed_end_hour
    else
      local_hour >= notification_allowed_start_hour || local_hour < notification_allowed_end_hour
    end
  end

  private

  def notification_time_zone_exists
    return if notification_time_zone.blank?
    return if ActiveSupport::TimeZone[notification_time_zone]

    errors.add(:notification_time_zone, 'is invalid')
  end
end
