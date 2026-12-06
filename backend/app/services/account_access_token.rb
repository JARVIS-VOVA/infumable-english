# frozen_string_literal: true

class AccountAccessToken
  LIFETIME = 15.minutes
  ALGORITHM = 'HS256'
  ISSUER = 'infumable-english'
  AUDIENCE = 'infumable-english-api'
  ID = /\A[1-9][0-9]{0,18}\z/

  def self.issue(user_session, now: Time.current)
    JWT.encode({ iss: ISSUER, aud: AUDIENCE, sub: user_session.user_id.to_s, sid: user_session.id.to_s,
                 iat: now.to_i, exp: (now + LIFETIME).to_i }, signing_key, ALGORITHM)
  end

  def self.read(token)
    return if token.blank?

    claims, = JWT.decode(token, signing_key, true, algorithms: [ALGORITHM],
                        iss: ISSUER, verify_iss: true, aud: AUDIENCE, verify_aud: true,
                        verify_iat: true, verify_expiration: true, required_claims: %w[iss aud sub sid iat exp])
    return unless ID.match?(claims['sub']) && ID.match?(claims['sid']) &&
                  claims['iat'].is_a?(Integer) && claims['exp'].is_a?(Integer) &&
                  (claims['exp'] - claims['iat']).between?(1, LIFETIME.to_i)

    claims
  rescue JWT::DecodeError, TypeError
    nil
  end

  def self.signing_key
    Rails.application.key_generator.generate_key('account access JWT v1', 32)
  end
  private_class_method :signing_key
end
