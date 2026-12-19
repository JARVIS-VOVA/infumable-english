# frozen_string_literal: true

class UserSettings < ApplicationRecord
  TRANSLATION_LANGUAGE_FORMAT = /\A[a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2}|-[0-9]{3})?\z/
  belongs_to :user, inverse_of: :user_settings

  scope :enabled, -> { where(notifications_enabled: true) }
  after_find :enforce_minimum_learning_threshold

  validates :notification_allowed_start_hour, :notification_allowed_end_hour,
            numericality: { only_integer: true, greater_than_or_equal_to: 0, less_than_or_equal_to: 23 }
  validates :learning_threshold,
            numericality: { only_integer: true, greater_than_or_equal_to: 3, less_than_or_equal_to: 2_147_483_647 }
  normalizes :translation_language, with: ->(language) { language&.strip&.downcase.presence }

  validates :translation_language, format: { with: TRANSLATION_LANGUAGE_FORMAT,
                                             message: 'must be a language code such as uk or pt-BR' }, allow_nil: true
  normalizes :time_zone, with: ->(time_zone) { TimeZoneNormalizer.normalize(time_zone) }
  validates :time_zone, presence: true
  validates :notification_interval_minutes, numericality: {
    only_integer: true, greater_than_or_equal_to: 15, less_than_or_equal_to: 2_147_483_647
  }
  validates :notifications_enabled, inclusion: { in: [true, false] }

  def notifications_allowed_now?(time = Time.current)
    return false unless notifications_enabled?

    local_hour = time.in_time_zone(time_zone).hour

    if notification_allowed_start_hour < notification_allowed_end_hour
      local_hour >= notification_allowed_start_hour && local_hour < notification_allowed_end_hour
    else
      local_hour >= notification_allowed_start_hour || local_hour < notification_allowed_end_hour
    end
  end

  private

  def enforce_minimum_learning_threshold
    self.learning_threshold = 3 if learning_threshold < 3
  end
end
