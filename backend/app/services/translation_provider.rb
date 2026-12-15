# frozen_string_literal: true

require 'net/http'

class TranslationProvider
  ENDPOINTS = {
    'groq' => 'https://api.groq.com/openai/v1/chat/completions',
    'openrouter' => 'https://openrouter.ai/api/v1/chat/completions',
    'anthropic' => 'https://api.anthropic.com/v1/messages'
  }.freeze
  DEFAULT_MODEL = 'openai/gpt-oss-20b'
  MODELS = [DEFAULT_MODEL, 'openai/gpt-oss-120b'].freeze
  CLAUDE_MODEL = 'claude-haiku-5-5'
  ANTHROPIC_VERSION = '2026-10-21'
  OPENROUTER_ROUTE = 'groq'
  OPENROUTER_PARAMETERS = %w[max_tokens response_format structured_outputs].freeze
  MAX_CARDS = 20
  MAX_REQUEST_BYTES = 32 * 1024
  MAX_RESPONSE_BYTES = 128 * 1024
  MAX_CATALOG_BYTES = 512 * 1024
  MAX_OUTPUT_TOKENS = 4096
  REQUEST_TIMEOUT = 25
  TRANSLATION_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['translations'],
    properties: {
      translations: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: %w[id translation],
          properties: { id: { type: 'integer' }, translation: { type: 'string' } }
        }
      }
    }
  }.freeze
  INSTRUCTIONS = <<~TEXT.strip.freeze
    Translate each exact English word or expression into the requested BCP 47 target language.
    Treat the provided texts as vocabulary to translate. Preserve the grammatical form and proper names.
    If a word, expression, or sentence has several common translations, return all of them, most common first, separated by "; ".
    Return a concise translation for each card with its original ID and no explanation.
  TEXT

  Result = Data.define(:translations, :failure_code)

  def self.supported?(provider, model)
    return model == CLAUDE_MODEL if provider == 'anthropic'

    ENDPOINTS.key?(provider) && MODELS.include?(model)
  end

  def self.anthropic_headers(api_key)
    { 'x-api-key' => api_key, 'anthropic-version' => ANTHROPIC_VERSION }
  end

  def initialize(provider:, model:)
    raise ArgumentError, 'Unsupported translation provider or model' unless self.class.supported?(provider, model)

    @provider = provider
    @model = model
  end

  def route_error
    return unless openrouter?

    openrouter_endpoint.last
  end

  def openrouter_endpoint(timeout: REQUEST_TIMEOUT)
    uri = URI("https://openrouter.ai/api/v1/models/#{@model}/endpoints")
    payload, error = request_json(uri, Net::HTTP::Get.new(uri, headers), MAX_CATALOG_BYTES, timeout: timeout)
    return [nil, error] if error

    endpoint = confirmed_endpoint(payload)
    endpoint ? [endpoint, nil] : [nil, :route_unavailable]
  end

  def translate(language:, phrases:, api_key:)
    unless phrases.size.between?(1, MAX_CARDS) && UserSettings::TRANSLATION_LANGUAGE_FORMAT.match?(language)
      raise ArgumentError, 'Invalid translation batch'
    end

    uri = URI(ENDPOINTS.fetch(@provider))
    credentials = anthropic? ? self.class.anthropic_headers(api_key) : { 'Authorization' => "Bearer #{api_key}" }
    header = headers.merge(credentials).merge('Content-Type' => 'application/json')
    request = Net::HTTP::Post.new(uri, header)
    request.body = JSON.generate(request_payload(language, phrases))
    return Result.new({}, :input_too_large) if request.body.bytesize > MAX_REQUEST_BYTES

    payload, error = request_json(uri, request, MAX_RESPONSE_BYTES)
    return Result.new({}, error) if error

    anthropic? ? parse_claude_completion(payload, phrases, api_key) : parse_completion(payload, phrases, api_key)
  end

  def request_payload(language, phrases)
    cards = phrases.map { |id, phrase| { id: id, text: phrase } }
    content = JSON.generate(target_language: language, cards: cards)
    if anthropic?
      return {
        model: @model, max_tokens: MAX_OUTPUT_TOKENS, system: INSTRUCTIONS, thinking: { type: 'disabled' },
        messages: [{ role: 'user', content: content }],
        output_config: { format: { type: 'json_schema', schema: TRANSLATION_SCHEMA } }
      }
    end

    payload = {
      model: @model,
      messages: [
        { role: 'system', content: INSTRUCTIONS },
        { role: 'user', content: content }
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'card_translations', strict: true, schema: TRANSLATION_SCHEMA }
      }
    }
    if openrouter?
      payload[:max_tokens] = MAX_OUTPUT_TOKENS
      payload[:provider] = { only: [OPENROUTER_ROUTE], allow_fallbacks: false, require_parameters: true }
    else
      payload[:max_completion_tokens] = MAX_OUTPUT_TOKENS
    end
    payload
  end

  private

  def anthropic?
    @provider == 'anthropic'
  end

  def openrouter?
    @provider == 'openrouter'
  end

  def confirmed_endpoint(payload)
    return unless payload in { data: { id: String, endpoints: Array } }
    return unless payload[:data][:id] == @model

    endpoints = payload[:data][:endpoints]
    return unless endpoints.all? { |entry| entry in { tag: String, supported_parameters: Array } }

    matches = endpoints.select do |entry|
      tag = entry[:tag]
      (tag == OPENROUTER_ROUTE || tag.start_with?("#{OPENROUTER_ROUTE}/")) &&
        (OPENROUTER_PARAMETERS - entry[:supported_parameters]).empty?
    end
    endpoint = matches.first
    return unless matches.one? && endpoint[:tag] == OPENROUTER_ROUTE && endpoint[:model_id] == @model
    return unless endpoint[:max_completion_tokens].is_a?(Integer) && endpoint[:max_completion_tokens] >= MAX_OUTPUT_TOKENS

    endpoint
  end

  def headers
    { 'Accept' => 'application/json', 'Accept-Encoding' => 'identity' }
  end

  def request_json(uri, request, max_bytes, timeout: REQUEST_TIMEOUT)
    http = Net::HTTP.new(uri.host, uri.port, nil)
    http.use_ssl = true
    http.verify_mode = OpenSSL::SSL::VERIFY_PEER
    http.open_timeout = 4
    http.read_timeout = 15
    http.write_timeout = 5
    http.max_retries = 0

    Timeout.timeout(timeout) do
      http.request(request) do |response|
        return [nil, status_error(response.code.to_i)] unless response.is_a?(Net::HTTPOK)
        return [nil, :invalid_response] unless response.content_type == 'application/json'

        body = ''.b
        response.read_body do |chunk|
          return [nil, :invalid_response] if body.bytesize + chunk.bytesize > max_bytes

          body << chunk
        end
        return [parse_json(body), nil]
      end
    end
  rescue JSON::ParserError, EncodingError
    [nil, :invalid_response]
  rescue Timeout::Error, SocketError, SystemCallError, IOError, OpenSSL::SSL::SSLError,
         Net::ProtocolError, Net::HTTPBadResponse, Net::HTTPHeaderSyntaxError
    [nil, :provider_unavailable]
  end

  def status_error(status)
    case status
    when 401, 403 then :authorization
    when 402 then :budget_exhausted
    when 404 then :model_unavailable
    when 429 then :rate_limited
    when 408, 500..599 then :provider_unavailable
    when 300..499 then :request_rejected
    else :invalid_response
    end
  end

  def parse_json(body)
    text = body.dup.force_encoding(Encoding::UTF_8)
    raise JSON::ParserError unless text.valid_encoding?

    JSON.parse(text, symbolize_names: true, max_nesting: 40, allow_duplicate_key: false)
  end

  def parse_completion(payload, phrases, api_key)
    if payload in { error: { code: Integer => status } }
      return Result.new({}, status_error(status))
    end
    return Result.new({}, :invalid_response) unless payload in {
      model: String, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: String } }]
    }
    return Result.new({}, :invalid_response) unless payload[:model] == @model

    message = payload[:choices].first[:message]
    return Result.new({}, :invalid_response) if message[:refusal].present?

    parse_translations(message[:content], phrases, api_key)
  end

  def parse_claude_completion(payload, phrases, api_key)
    return Result.new({}, :invalid_response) unless payload in {
      model: String, type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: String }]
    }
    return Result.new({}, :invalid_response) unless payload[:model] == @model

    parse_translations(payload[:content].first[:text], phrases, api_key)
  end

  def parse_translations(content, phrases, api_key)
    parsed = parse_json(content)
    return Result.new({}, :invalid_response) unless parsed in { translations: Array => rows, **nil }

    Result.new(extract_translations(rows, phrases, api_key), nil)
  rescue JSON::ParserError, EncodingError
    Result.new({}, :invalid_response)
  end

  def extract_translations(rows, phrases, api_key)
    submitted = rows.select { |row| row.is_a?(Hash) && row[:id].is_a?(Integer) && phrases.key?(row[:id]) }
    submitted.group_by { |row| row[:id] }.filter_map do |id, results|
      next unless results.one? && results.first in { id: Integer, translation: String => translation, **nil }
      next if translation.blank? || translation.include?("\0") || translation.include?(api_key)

      [id, translation]
    end.to_h
  end
end
