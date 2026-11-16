# frozen_string_literal: true

require 'uri'

class WebPushEndpoint
  class InvalidEndpoint < StandardError; end

  # Restrict outbound requests to browser-operated push services. Checking only
  # DNS at registration time would leave a DNS-rebinding window before delivery.
  EXACT_HOSTS = %w[fcm.googleapis.com updates.push.services.mozilla.com].freeze
  HOST_SUFFIXES = %w[.push.apple.com .notify.windows.com].freeze

  def self.valid?(endpoint)
    uri = URI.parse(endpoint.to_s)
    return false unless uri.is_a?(URI::HTTPS) && uri.port == 443
    return false if uri.userinfo || uri.fragment || uri.path.blank? || uri.path == '/'

    host = uri.host.to_s.downcase
    EXACT_HOSTS.include?(host) || HOST_SUFFIXES.any? { |suffix| host.end_with?(suffix) }
  rescue URI::InvalidURIError
    false
  end

  def self.validate!(endpoint)
    return if valid?(endpoint)

    raise InvalidEndpoint, 'Endpoint must use HTTPS and a supported browser push service'
  end
end
