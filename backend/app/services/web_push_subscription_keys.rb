# frozen_string_literal: true

require 'base64'
require 'openssl'

class WebPushSubscriptionKeys
  def self.valid_public_key?(value)
    bytes = decode(value)
    return false unless bytes&.bytesize == 65 && bytes.getbyte(0) == 4

    group = OpenSSL::PKey::EC::Group.new('prime256v1')
    OpenSSL::PKey::EC::Point.new(group, OpenSSL::BN.new(bytes, 2)).on_curve?
  rescue OpenSSL::OpenSSLError
    false
  end

  def self.valid_auth?(value)
    decode(value)&.bytesize == 16
  end

  def self.decode(value)
    return unless value.is_a?(String) && value.bytesize <= 88 && value.match?(/\A[A-Za-z0-9_-]+={0,2}\z/)

    Base64.urlsafe_decode64(value)
  rescue ArgumentError
    nil
  end
  private_class_method :decode
end
