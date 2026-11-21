# frozen_string_literal: true

class PushSubscription < ApplicationRecord
  belongs_to :user
  has_many :push_notification_deliveries, dependent: :nullify

  scope :enabled, -> { where(enabled: true) }

  validates :endpoint, :p256dh, :auth, :last_seen_at, presence: true
  validates :enabled, inclusion: { in: [true, false] }
  validates :endpoint, uniqueness: true
  validates :failure_count, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
  validate :endpoint_is_safe, if: :will_save_change_to_endpoint?
  validate :push_keys_are_valid, if: :push_keys_changed?

  before_update :advance_review_revision

  def self.disable_for_sign_out
    where(enabled: true).update_all(['enabled = ?, review_revision = review_revision + 1', false])
  end

  def matches_browser_keys?(keys)
    ActiveSupport::SecurityUtils.secure_compare(p256dh, keys&.[](:p256dh).to_s) &&
      ActiveSupport::SecurityUtils.secure_compare(auth, keys&.[](:auth).to_s)
  end

  def device_name
    self[:device_name].presence || auto_device_name
  end

  def healthy?
    last_delivery_status.blank? || last_delivery_status == 'sent'
  end

  def record_delivery_success!
    update!(
      last_delivery_status: 'sent',
      last_delivery_error: nil,
      last_delivery_at: Time.current,
      last_successful_delivery_at: Time.current,
      failure_count: 0
    )
  end

  def record_delivery_failure!(error_message:)
    update!(
      last_delivery_status: 'failed',
      last_delivery_error: error_message,
      last_delivery_at: Time.current,
      last_failed_delivery_at: Time.current,
      failure_count: failure_count + 1
    )
  end

  def browser_name
    case user_agent.to_s
    when /Edg\// then 'Edge'
    when /CriOS\// then 'Chrome'
    when /FxiOS\// then 'Firefox'
    when /Chrome\// then 'Chrome'
    when /Firefox\// then 'Firefox'
    when /Version\/.+Safari\// then 'Safari'
    when /Safari\// then 'Safari'
    end
  end

  def platform_name
    case user_agent.to_s
    when /iPhone/ then 'iPhone'
    when /iPad/ then 'iPad'
    when /Android/ then 'Android'
    when /Macintosh|Mac OS X/ then 'macOS'
    when /Windows/ then 'Windows'
    when /Linux/ then 'Linux'
    end
  end

  private

  def advance_review_revision
    if will_save_change_to_enabled? || will_save_change_to_user_id? || will_save_change_to_endpoint? || push_keys_changed?
      self.review_revision += 1
    end
  end

  def push_keys_changed?
    new_record? || will_save_change_to_p256dh? || will_save_change_to_auth?
  end

  def push_keys_are_valid
    if p256dh.present? && !WebPushSubscriptionKeys.valid_public_key?(p256dh)
      errors.add(:p256dh, 'must be a valid P-256 public key')
    end
    if auth.present? && !WebPushSubscriptionKeys.valid_auth?(auth)
      errors.add(:auth, 'must be a base64url-encoded 16-byte secret')
    end
  end

  def endpoint_is_safe
    errors.add(:endpoint, 'must use HTTPS and a supported browser push service') unless WebPushEndpoint.valid?(endpoint)
  end

  def auto_device_name
    [browser_name, platform_name].compact.join(' on ').presence || 'Unknown device'
  end
end
