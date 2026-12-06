# frozen_string_literal: true

RSpec.describe 'Source translation cost estimates', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:owner) { create(:user, translation_language: 'pt-BR') }
  let(:source) { owner.sources.create!(title: 'Vocabulary') }
  let(:card) { source.terms.create!(phrase: 'Jump') }
  let(:http) { instance_double(Net::HTTP).as_null_object }
  let(:secret) { 'saved-translation-key' }

  before do
    travel_to Time.zone.local(2026, 11, 25, 12)
    stub_const('TranslationCostEstimate::OPENROUTER_RATES', ActiveSupport::Cache::MemoryStore.new)
    allow(Net::HTTP).to receive(:new).and_return(http)
  end

  after { travel_back }

  it 'uses the selected saved phrases and target language without generating or writing', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    long_card = source.terms.create!(phrase: 'The quick brown fox jumped over the lazy dog')
    source.terms.create!(phrase: 'Irrelevant wording')
    original = card.attributes
    estimate([card.id])
    item = json_response.fetch(:estimate)
    expect(item).to include(target_language: 'pt-br', cards: [{ id: card.id, phrase: 'Jump' }], valid_for_ms: 300_000)
    expect(item.fetch(:text_only_usd)).to be_between(0, 0.001).exclusive
    expect(item.fetch(:at_output_limit_usd)).to be > item.fetch(:text_only_usd)

    estimate([card.id, long_card.id])
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(model: model, route: nil)
    expect(json_response.dig(:estimate, :text_only_usd)).to be > item.fetch(:text_only_usd)
    expect(card.reload.attributes).to eq(original)
    expect(response.headers).to include('Cache-Control' => 'no-store')
    expect(response.headers['Set-Cookie']).to be_nil
    expect(Net::HTTP).not_to have_received(:new)
  end

  it 'uses only the pinned OpenRouter endpoint rates via a credential-free catalog GET', :aggregate_failures do
    sign_in_account(owner)
    connect('openrouter')
    pinned = endpoint('groq', { prompt: '0.00000010', completion: '0.00000040' })
    cheap = endpoint('alternative', { prompt: '0.00000001', completion: '0.00000002' })
    allow(http).to receive(:request).with(instance_of(Net::HTTP::Get)).and_yield(catalog(cheap, pinned))

    estimate([card.id], provider: 'openrouter')
    priced = json_response.fetch(:estimate)
    expect(json_response).to include(model: model, route: 'groq')
    expect(priced.fetch(:at_output_limit_usd)).to be > 4096 * 0.00000040
    expect(response.body).not_to include(secret, 'alternative')
    estimate([card.id], provider: 'openrouter')
    expect(http).to have_received(:request).once do |request|
      expect(request).to be_a(Net::HTTP::Get)
      expect(request.path).to eq("/api/v1/models/#{model}/endpoints")
      expect(request['Authorization']).to be_nil
      expect(request.body).to be_nil
    end

    travel 5.minutes + 1.second
    allow(http).to receive(:request).with(instance_of(Net::HTTP::Get)).and_raise(Net::ReadTimeout)
    estimate([card.id], provider: 'openrouter')
    expect(json_response).to include(estimate: nil)
    expect(http).to have_received(:request).twice

    allow(http).to receive(:request).with(instance_of(Net::HTTP::Get)).and_yield(catalog(pinned))
    estimate([card.id], provider: 'openrouter')
    expect(json_response).to include(estimate: nil)
    expect(http).to have_received(:request).twice

    travel 6.seconds
    estimate([card.id], provider: 'openrouter')
    expect(json_response.fetch(:estimate)).to be_present
    expect(http).to have_received(:request).exactly(3).times
  end

  it 'shares one OpenRouter refresh and reports concurrent estimates as pending without waiting', :aggregate_failures do
    sign_in_account(owner)
    connect('openrouter')
    card_id = card.id
    started = Queue.new
    resume = Queue.new
    caller = Thread.current
    metadata = catalog(endpoint('groq', { prompt: '0.00000010', completion: '0.00000040' }))
    allow(http).to receive(:request).with(instance_of(Net::HTTP::Get)) do |_, &receive|
      unless Thread.current == caller
        started << true
        raise 'Catalog test timed out' unless resume.pop(timeout: 5)
      end
      receive.call(metadata)
    end
    leader = Thread.new do
      TranslationCostEstimate.new(provider: 'openrouter', model: model).call(language: 'pt-br', phrases: { card_id => 'Go' })
    end
    expect(started.pop(timeout: 2)).to be(true)

    Timeout.timeout(2) { estimate([card_id], provider: 'openrouter') }
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(estimate: nil, route: 'groq')
    expect(http).to have_received(:request).once

    resume << true
    expect(leader.join(2)&.value).to include(:text_only_usd)
    estimate([card_id], provider: 'openrouter')
    expect(response).to have_http_status(:ok)
    expect(json_response.dig(:estimate, :cards)).to eq([{ id: card_id, phrase: 'Jump' }])
    expect(http).to have_received(:request).once
  ensure
    resume&.push(true)
    leader&.join(5)
  end

  it 'withholds OpenRouter pricing when the route is ambiguous or rates are malformed', :aggregate_failures do
    sign_in_account(owner)
    connect('openrouter')
    prices = { prompt: '0.000000075', completion: '0.00000030' }
    allow(http).to receive(:request).and_yield(catalog(endpoint('groq', prices), endpoint('groq/fp4', prices)))
    estimate([card.id], provider: 'openrouter')
    expect(json_response).to include(estimate: nil)

    travel 6.seconds
    allow(http).to receive(:request).and_yield(catalog(endpoint('groq', prices.merge(prompt: 'NaN'))))
    estimate([card.id], provider: 'openrouter')
    expect(json_response).to include(estimate: nil)
    expect(http).to have_received(:request).twice
    expect(http).not_to have_received(:request).with(instance_of(Net::HTTP::Post))
  end

  it 'shows unavailable when the target, connected provider, saved selection or fresh rate is missing',
     :aggregate_failures do
    sign_in_account(owner)
    estimate([card.id], provider: 'openrouter')
    expect(response).to have_http_status(:unprocessable_content)

    connect('groq')
    unsaved_for_source = owner.sources.create!(title: 'Another').terms.create!(phrase: 'Outside')
    estimate([card.id, unsaved_for_source.id])
    expect(json_response).to include(estimate: nil)
    owner.update!(translation_language: nil)
    estimate([card.id])
    expect(json_response).to include(estimate: nil)

    owner.update!(translation_language: 'pt-br')
    travel 91.days
    sign_in(owner)
    estimate([card.id])
    expect(json_response).to include(estimate: nil)
    expect(Net::HTTP).not_to have_received(:new)
  end

  it 'rejects anonymous or non-owner requests before consulting the provider', :aggregate_failures do
    estimate([card.id], provider: 'openrouter')
    expect(response).to have_http_status(:unauthorized)

    reader = create(:user)
    sign_in_account(reader)
    estimate([card.id], provider: 'openrouter')
    expect(response).to have_http_status(:conflict)
    estimate([card.id], provider: 'openrouter', account: reader)
    expect(response).to have_http_status(:not_found)
    expect(Net::HTTP).not_to have_received(:new)
  end

  def connect(provider)
    owner.ai_provider_keys.create!(provider: provider, name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: secret)
  end

  def sign_in_account(user)
    post '/api/v1/sessions', params: { session: { email: user.email, password: user.password } }, as: :json
  end

  def model
    TranslationProvider::DEFAULT_MODEL
  end

  def estimate(ids, provider: 'groq', account: owner)
    connection = owner.ai_provider_keys.find_by(provider: provider)
    get "/api/v1/sources/#{source.id}/translation_cost_estimate",
        params: { expected_user_id: account.id, provider_key_id: connection&.id, model: model, term_ids: ids }
  end

  def endpoint(tag, pricing)
    { tag: tag, model_id: model, pricing: pricing, context_length: 131_072, max_completion_tokens: 65_536,
      supported_parameters: TranslationProvider::OPENROUTER_PARAMETERS }
  end

  def catalog(*endpoints)
    response = Net::HTTPOK.new('1.1', '200', 'OK')
    response['Content-Type'] = 'application/json'
    allow(response).to receive(:read_body).and_yield({ data: { id: model, endpoints: endpoints } }.to_json)
    response
  end
end
