# frozen_string_literal: true

require 'net/http'

class TranslationProviderKeyVerification
  ENDPOINTS = {
    'groq' => 'https://api.groq.com/openai/v1/models',
    'openrouter' => 'https://openrouter.ai/api/v1/key',
    'anthropic' => "https://api.anthropic.com/v1/models/#{TranslationProvider::CLAUDE_MODEL}"
  }.freeze
  MAX_RESPONSE_BYTES = 128 * 1024

  def self.call(provider, api_key)
    uri = URI(ENDPOINTS.fetch(provider))
    credentials = if provider == 'anthropic'
      TranslationProvider.anthropic_headers(api_key)
    else
      { 'Authorization' => "Bearer #{api_key}" }
    end
    request = Net::HTTP::Get.new(uri, credentials.merge('Accept' => 'application/json', 'Accept-Encoding' => 'identity'))
    http = Net::HTTP.new(uri.host, uri.port, nil)
    http.use_ssl = true
    http.verify_mode = OpenSSL::SSL::VERIFY_PEER
    http.open_timeout = 3
    http.read_timeout = 5
    http.write_timeout = 5
    http.max_retries = 0

    Timeout.timeout(10) do
      http.request(request) { |response| return verify_response(provider, response) }
    end
  rescue Timeout::Error, SocketError, SystemCallError, IOError, OpenSSL::SSL::SSLError,
         Net::ProtocolError, Net::HTTPBadResponse, Net::HTTPHeaderSyntaxError
    :unavailable
  end

  def self.verify_response(provider, response)
    return :rejected if response.is_a?(Net::HTTPUnauthorized) || response.is_a?(Net::HTTPForbidden)
    return :unavailable unless response.is_a?(Net::HTTPOK) && response.content_type == 'application/json'

    body = ''.b
    response.read_body do |chunk|
      return :unavailable if body.bytesize + chunk.bytesize > MAX_RESPONSE_BYTES

      body << chunk
    end

    case [provider, JSON.parse(body, symbolize_names: true)]
    in ['groq', { object: 'list', data: Array => models }]
      models.all? { |model| model in { object: 'model', id: String } } ? :verified : :unavailable
    in ['openrouter', { data: { is_management_key: true } }] | ['openrouter', { data: { is_provisioning_key: true } }]
      :restricted
    in ['openrouter', { data: { is_management_key: false } }]
      :verified
    in ['anthropic', { type: 'model', id: TranslationProvider::CLAUDE_MODEL }]
      :verified
    else
      :unavailable
    end
  rescue JSON::ParserError
    :unavailable
  end
  private_class_method :verify_response
end
