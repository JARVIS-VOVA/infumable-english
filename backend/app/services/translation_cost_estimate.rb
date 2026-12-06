# frozen_string_literal: true

require 'bigdecimal'

class TranslationCostEstimate
  Rates = Data.define(:input, :output, :context, :max_prompt, :expires_at)
  RATE_TTL = 5.minutes
  UNAVAILABLE_RATE_TTL = 5.seconds
  REFRESH_IN_PROGRESS = :refresh_in_progress
  OPENROUTER_RATES = ActiveSupport::Cache::MemoryStore.new
  OPENROUTER_RATE_LOCKS = TranslationProvider::MODELS.to_h do |model|
    [[model, TranslationProvider::OPENROUTER_ROUTE].freeze, Mutex.new]
  end.freeze
  # NOTE: Direct Groq rates are a dated snapshot of https://console.groq.com/docs/models.
  GROQ_RATES_VERIFIED_ON = Date.new(2026, 11, 25)
  GROQ_RATES = {
    'openai/gpt-oss-20b' => [BigDecimal('0.000000075'), BigDecimal('0.00000030')]
  }.freeze
  # NOTE: Claude Haiku 5.5 rates for prompts up to 100,000 tokens from https://platform.claude.com/docs/en/about-claude/pricing.
  ANTHROPIC_RATES_VERIFIED_ON = Date.new(2026, 12, 6)
  CLAUDE_INPUT_RATE = BigDecimal('0.00000010')
  CLAUDE_OUTPUT_RATE = BigDecimal('0.00000050')
  USD_RATE_FORMAT = /\A\d{1,3}(?:\.\d{1,18})?\z/

  def initialize(provider:, model:)
    @provider = provider
    @model = model
    @transport = TranslationProvider.new(provider: provider, model: model)
  end

  def call(language:, phrases:)
    payload = @transport.request_payload(language, phrases)
    return if JSON.generate(payload).bytesize > TranslationProvider::MAX_REQUEST_BYTES

    input_tokens = approximate_tokens(JSON.generate(payload.slice(:messages, :response_format, :system, :output_config)))
    output_limit = TranslationProvider::MAX_OUTPUT_TOKENS
    rates = case @provider
    when 'groq' then groq_rates
    when 'anthropic' then anthropic_rates
    else openrouter_rates
    end
    return REFRESH_IN_PROGRESS if rates == REFRESH_IN_PROGRESS
    return unless rates.is_a?(Rates) && input_tokens + output_limit <= rates.context
    return if rates.max_prompt && input_tokens > rates.max_prompt

    valid_for_ms = ((rates.expires_at - Time.current) * 1000).floor
    return unless valid_for_ms.positive?

    input_cost = rates.input * input_tokens
    text_tokens = [approximate_output_tokens(phrases), output_limit].min
    {
      text_only_usd: (input_cost + rates.output * text_tokens).to_f,
      at_output_limit_usd: (input_cost + rates.output * output_limit).to_f,
      valid_for_ms: valid_for_ms
    }
  end

  private

  # NOTE: Roughly four UTF-8 bytes per token. The output sample includes JSON and room for translated text to expand.
  def approximate_tokens(text)
    text.bytesize.fdiv(4).ceil
  end

  def approximate_output_tokens(phrases)
    output = phrases.map { |id, phrase| { id: id, translation: phrase } }
    approximate_tokens(JSON.generate(translations: output)) + phrases.values.sum { |phrase| approximate_tokens(phrase) }
  end

  def groq_rates
    input, output = GROQ_RATES[@model]
    return unless input

    snapshot_expiry = (GROQ_RATES_VERIFIED_ON + 90.days).in_time_zone
    Rates.new(input, output, 131_072, nil, [snapshot_expiry, RATE_TTL.from_now].min)
  end

  def openrouter_rates
    key = [@model, TranslationProvider::OPENROUTER_ROUTE]
    cached = OPENROUTER_RATES.read(key)
    return cached if cached

    lock = OPENROUTER_RATE_LOCKS.fetch(key)
    return OPENROUTER_RATES.read(key) || REFRESH_IN_PROGRESS unless lock.try_lock

    begin
      OPENROUTER_RATES.fetch(key) do |_, options|
        endpoint, = @transport.openrouter_endpoint(timeout: 5)
        rates = endpoint_rates(endpoint)
        options.expires_in = rates ? RATE_TTL : UNAVAILABLE_RATE_TTL
        rates || :unavailable
      end
    ensure
      lock.unlock
    end
  end

  def anthropic_rates
    snapshot_expiry = (ANTHROPIC_RATES_VERIFIED_ON + 90.days).in_time_zone
    Rates.new(CLAUDE_INPUT_RATE, CLAUDE_OUTPUT_RATE, 1_000_000, 100_000, [snapshot_expiry, RATE_TTL.from_now].min)
  end

  def endpoint_rates(endpoint)
    return unless endpoint in { pricing: Hash => pricing, context_length: Integer => context }

    input = decimal_rate(pricing[:prompt])
    output = decimal_rate(pricing[:completion])
    max_prompt = endpoint[:max_prompt_tokens]
    return unless input && output && context.positive? && (max_prompt.nil? || max_prompt.is_a?(Integer))
    return unless pricing.values_at(:request, :internal_reasoning).compact.all? { |value| decimal_rate(value)&.zero? }

    Rates.new(input, output, context, max_prompt, RATE_TTL.from_now)
  end

  def decimal_rate(value)
    BigDecimal(value) if value.is_a?(String) && USD_RATE_FORMAT.match?(value)
  end
end
