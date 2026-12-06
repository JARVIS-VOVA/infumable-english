# frozen_string_literal: true

class AccountRefreshToken
  ENCODED_LENGTH = 43
  FORMAT = /\A([1-9][0-9]{0,18})\.([A-Za-z0-9_-]{#{ENCODED_LENGTH}})\z/

  def self.issue
    SecureRandom.urlsafe_base64(32)
  end

  def self.read(cookie)
    FORMAT.match(cookie.to_s)&.captures
  end

  def self.digest(token)
    Digest::SHA256.hexdigest(token)
  end
end
