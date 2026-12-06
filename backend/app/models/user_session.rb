# frozen_string_literal: true

class UserSession < ApplicationRecord
  INACTIVITY_LIMIT = 30.days

  belongs_to :user

  scope :unrevoked, -> { where(revoked_at: nil) }
  scope :active_at, ->(now) { unrevoked.where('expires_at > ?', now) }

  def self.start(user:, user_agent:, previous: nil)
    refresh = AccountRefreshToken.issue
    user_session = transaction do
      now = Time.current
      current = user.user_sessions.create!(browser_name: BrowserIdentity.browser_name(user_agent),
                                           platform_name: BrowserIdentity.platform_name(user_agent),
                                           signed_in_at: now, last_active_at: now, expires_at: now + INACTIVITY_LIMIT,
                                           refresh_token_digest: AccountRefreshToken.digest(refresh))
      previous&.revoke!
      current
    end
    [user_session, refresh]
  end

  def active_at?(now)
    revoked_at.nil? && expires_at > now
  end

  def refresh_token_matches?(token)
    ActiveSupport::SecurityUtils.secure_compare(refresh_token_digest, AccountRefreshToken.digest(token))
  end

  def record_activity(at)
    self.class.active_at(at).where(id: id, last_active_at: ...at)
        .update_all(last_active_at: at, expires_at: at + INACTIVITY_LIMIT)
  end

  def revoke!
    with_lock { update!(revoked_at: Time.current) unless revoked_at? }
  end

  def revoke_others!
    user.with_learning_lock do
      sessions = user.user_sessions.unrevoked.order(:id).lock.to_a
      initiating_session = sessions.find { |user_session| user_session.id == id }
      next false unless initiating_session&.active_at?(Time.current)

      sessions.each { |user_session| user_session.revoke! unless user_session.id == id }
      true
    end
  end
end
