# frozen_string_literal: true

class User < ApplicationRecord
  SETTINGS_ATTRIBUTES = %i[
    notifications_enabled notification_interval_minutes
    notification_allowed_start_hour notification_allowed_end_hour time_zone learning_threshold translation_language
    notification_translation_enabled
  ].freeze

  has_secure_password reset_token: false

  has_many :user_sessions, dependent: :delete_all
  has_many :sources, dependent: :destroy
  has_many :terms, through: :sources
  has_many :push_subscriptions, dependent: :destroy
  has_many :push_notification_deliveries, dependent: :destroy
  has_many :ai_provider_keys, dependent: :delete_all
  has_one :user_settings, dependent: :destroy, autosave: true, inverse_of: :user, validate: false

  after_initialize :ensure_user_settings, if: :new_record?

  delegate(*SETTINGS_ATTRIBUTES, :notifications_enabled?, :notification_translation_enabled?, :notifications_allowed_now?,
           to: :user_settings)
  delegate(*SETTINGS_ATTRIBUTES.map { |attribute| "#{attribute}=" }, to: :ensure_user_settings)

  normalizes :email, with: ->(email) { email.strip.downcase }
  normalizes :username, with: ->(username) { username&.strip }

  validates :email, presence: true, uniqueness: { case_sensitive: false }, format: { with: /\A[^@\s]+@[^@\s]+\z/ }
  validates :password, length: { minimum: 6 }, allow_nil: true
  validates :username, presence: true,
                       allow_blank: false,
                       uniqueness: { case_sensitive: false }
  validate :user_settings_valid

  def with_learning_lock
    # NOTE: Serialize learning writes while allowing foreign-key checks on the account.
    with_lock('FOR NO KEY UPDATE') { yield }
  end

  private

  def ensure_user_settings
    user_settings || build_user_settings
  end

  def user_settings_valid
    settings = ensure_user_settings
    return if settings.valid?

    settings.errors.each { |error| errors.import(error) }
  end
end
