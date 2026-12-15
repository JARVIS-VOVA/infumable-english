# frozen_string_literal: true

RSpec.describe TranslationProvider do
  let(:model) { 'openai/gpt-oss-20b' }
  let(:api_key) { 'testing-provider-secret' }
  let(:http) { instance_double(Net::HTTP).as_null_object }

  before { allow(Net::HTTP).to receive(:new).and_return(http) }

  it 'sends only the exact selected text and language in a strict Groq completion', :aggregate_failures do
    completion = completion_body([{ id: 1, translation: 'molhes' }])
    allow(http).to receive(:request).and_yield(response_with(completion))
    provider = described_class.new(provider: 'groq', model: model)

    result = provider.translate(language: 'pt-br', phrases: { 1 => "Don't", 2 => 'BANKS' }, api_key: api_key)

    expect(result.translations).to eq(1 => 'molhes')
    expect(Net::HTTP).to have_received(:new).with('api.groq.com', 443, nil)
    expect(http).to have_received(:use_ssl=).with(true)
    expect(http).to have_received(:verify_mode=).with(OpenSSL::SSL::VERIFY_PEER)
    expect(http).to have_received(:max_retries=).with(0)
    expect(http).to have_received(:request).once do |request|
      expect(request).to be_a(Net::HTTP::Post)
      expect(request.path).to eq('/openai/v1/chat/completions')
      expect(request['Authorization']).to eq("Bearer #{api_key}")
      expect(request.body).not_to include(api_key)
      payload = JSON.parse(request.body, symbolize_names: true)
      data = JSON.parse(payload.fetch(:messages).last.fetch(:content), symbolize_names: true)
      expect(data).to eq(target_language: 'pt-br', cards: [{ id: 1, text: "Don't" }, { id: 2, text: 'BANKS' }])
      expect(payload[:model]).to eq(model)
      expect(payload[:response_format]).to include(type: 'json_schema', json_schema: include(strict: true))
      expect(payload[:max_completion_tokens]).to eq(described_class::MAX_OUTPUT_TOKENS)
    end
  end

  it 'keeps every translation variant separated by semicolons' do
    completion = completion_body([{ id: 1, translation: 'берег; банк; покладатися' }])
    allow(http).to receive(:request).and_yield(response_with(completion))
    provider = described_class.new(provider: 'groq', model: model)

    result = provider.translate(language: 'uk', phrases: { 1 => 'Bank' }, api_key: api_key)

    expect(result.translations).to eq(1 => 'берег; банк; покладатися')
    expect(described_class::INSTRUCTIONS).to include('separated by "; "')
  end

  it 'pins OpenRouter to its only matching structured-output route', :aggregate_failures do
    completion = completion_body([{ id: 1, translation: 'берег' }])
    allow(http).to receive(:request).and_yield(response_with(completion))
    allow(http).to receive(:request).with(instance_of(Net::HTTP::Get)).and_yield(response_with(catalog_body))
    provider = described_class.new(provider: 'openrouter', model: model)

    expect(provider.route_error).to be_nil
    expect(provider.translate(language: 'uk', phrases: { 1 => 'Bank' }, api_key: api_key).translations).to eq(1 => 'берег')
    expect(Net::HTTP).to have_received(:new).with('openrouter.ai', 443, nil).twice
    expect(http).to have_received(:request).with(instance_of(Net::HTTP::Get)).once do |request|
      expect(request.path).to eq("/api/v1/models/#{model}/endpoints")
      expect(request['Authorization']).to be_nil
    end
    expect(http).to have_received(:request).with(instance_of(Net::HTTP::Post)).once do |request|
      expect(request.path).to eq('/api/v1/chat/completions')
      expect(request['Authorization']).to eq("Bearer #{api_key}")
      payload = JSON.parse(request.body, symbolize_names: true)
      expect(payload[:provider]).to eq(only: ['groq'], allow_fallbacks: false, require_parameters: true)
      expect(payload[:max_tokens]).to eq(described_class::MAX_OUTPUT_TOKENS)
    end
  end

  it 'detects a missing or ambiguous OpenRouter endpoint before chat completion', :aggregate_failures do
    provider = described_class.new(provider: 'openrouter', model: model)
    allow(http).to receive(:request).and_yield(response_with(catalog_body('groq', 'groq/turbo')))
    expect(provider.route_error).to eq(:route_unavailable)

    allow(http).to receive(:request).and_yield(response_with(catalog_body('deepinfra', 'groq/turbo')))
    expect(provider.route_error).to eq(:route_unavailable)
  end

  it 'keeps only valid unique integer IDs from the submitted cards', :aggregate_failures do
    rows = [
      { id: 1, translation: 'вода' },
      { id: 2, translation: 'книга' },
      { id: 2 },
      { id: '3', translation: 'вогонь' },
      { id: 4, translation: 'земля', extra: 'untrusted diagnostic' },
      { id: 5, translation: "\0" },
      { id: 6, translation: "\t " },
      { id: 7, translation: api_key },
      { id: 99, translation: 'wrong card' }
    ]
    allow(http).to receive(:request).and_yield(response_with(completion_body(rows)))
    provider = described_class.new(provider: 'groq', model: model)
    phrases = (1..7).index_with { |id| "Card #{id}" }

    result = provider.translate(language: 'uk', phrases: phrases, api_key: api_key)

    expect(result.translations).to eq(1 => 'вода')
    expect(result.failure_code).to be_nil
    expect(result.inspect).not_to include(api_key, 'untrusted diagnostic', 'wrong card')
  end

  it 'rejects malformed, oversized, wrong-model and ambiguous JSON completions', :aggregate_failures do
    provider = described_class.new(provider: 'groq', model: model)
    bad_documents = [
      'invalid JSON provider details',
      ' ' * (described_class::MAX_RESPONSE_BYTES + 1),
      completion_body([], content: '{"translations":{},"translations":[]}'),
      completion_body([{ id: 1, translation: 'вода' }], response_model: 'openai/gpt-oss-120b'),
      completion_body([], content: '{"translations":[],"extra":true}'),
      "{\"invalid UTF-8\":\"\xFF\"}".b
    ]

    bad_documents.each do |body|
      allow(http).to receive(:request).and_yield(response_with(body))
      result = provider.translate(language: 'uk', phrases: { 1 => 'Water' }, api_key: api_key)
      expect(result).to have_attributes(failure_code: :invalid_response, translations: {})
    end
  end

  it 'classifies HTTP errors without using response bodies or retrying redirects', :aggregate_failures do
    provider = described_class.new(provider: 'groq', model: model)
    statuses = {
      Net::HTTPAccepted => ['202', :invalid_response],
      Net::HTTPFound => ['302', :request_rejected],
      Net::HTTPUnauthorized => ['401', :authorization],
      Net::HTTPPaymentRequired => ['402', :budget_exhausted],
      Net::HTTPNotFound => ['404', :model_unavailable],
      Net::HTTPTooManyRequests => ['429', :rate_limited],
      Net::HTTPServiceUnavailable => ['503', :provider_unavailable]
    }
    statuses.each do |response_class, (status, failure)|
      response = response_class.new('1.1', status, "Do not record this: #{api_key}")
      response['Location'] = 'https://example.com/'
      allow(http).to receive(:request).and_yield(response)

      result = provider.translate(language: 'uk', phrases: { 1 => 'Water' }, api_key: api_key)
      expect(result).to have_attributes(translations: {}, failure_code: failure)
    end
    expect(http).to have_received(:request).exactly(statuses.size).times
    expect(Net::HTTP).to have_received(:new).with('api.groq.com', 443, nil).exactly(statuses.size).times
  end

  it 'handles a transport error and an embedded provider error without exposing diagnostics', :aggregate_failures do
    provider = described_class.new(provider: 'openrouter', model: model)
    allow(http).to receive(:request).and_raise(Net::ReadTimeout, api_key)
    result = provider.translate(language: 'uk', phrases: { 1 => 'Water' }, api_key: api_key)
    expect(result).to have_attributes(translations: {}, failure_code: :provider_unavailable)

    body = { error: { code: 402, message: api_key } }.to_json
    allow(http).to receive(:request).and_yield(response_with(body))
    result = provider.translate(language: 'uk', phrases: { 1 => 'Water' }, api_key: api_key)
    expect(result).to have_attributes(translations: {}, failure_code: :budget_exhausted)
    expect(result.inspect).not_to include(api_key)
  end

  it 'enforces both card and request size before contacting the provider', :aggregate_failures do
    provider = described_class.new(provider: 'groq', model: model)

    expect do
      phrases = (1..21).index_with { 'Card' }
      provider.translate(language: 'uk', phrases: phrases, api_key: api_key)
    end.to raise_error(ArgumentError, 'Invalid translation batch')
    result = provider.translate(language: 'uk', phrases: { 1 => 'X' * 40_000 }, api_key: api_key)
    expect(result.failure_code).to eq(:input_too_large)
    expect(Net::HTTP).not_to have_received(:new)
  end

  def completion_body(rows, content: nil, response_model: model)
    content ||= { translations: rows }.to_json
    { model: response_model, choices: [{ index: 0, finish_reason: 'stop',
                                        message: { role: 'assistant', content: content } }] }.to_json
  end

  def catalog_body(*tags)
    tags = ['groq'] if tags.empty?
    endpoints = tags.map do |tag|
      { tag: tag, model_id: model, max_completion_tokens: 65_536, supported_parameters: described_class::OPENROUTER_PARAMETERS }
    end
    { data: { id: model, endpoints: endpoints } }.to_json
  end

  def response_with(body)
    response = Net::HTTPOK.new('1.1', '200', 'OK')
    response['Content-Type'] = 'application/json'
    allow(response).to receive(:read_body).and_yield(body)
    response
  end
end
