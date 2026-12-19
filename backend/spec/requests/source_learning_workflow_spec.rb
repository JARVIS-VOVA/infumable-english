# frozen_string_literal: true

RSpec.describe 'Source learning workflow', type: :request do
  include ActiveJob::TestHelper
  include ActiveSupport::Testing::TimeHelpers

  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'Imported dialogue') }
  let(:source_path) { "/api/v1/sources/#{source.id}" }
  let(:http) { instance_double(Net::HTTP).as_null_object }
  let(:other_words) do
    %w[acorn apple beach bird book bread cloud coast door field flower forest garden hill lake leaf moon road rock sky]
  end

  before { allow(TermPushCadence).to receive(:daily_focus_sent_today?).and_return(true) }

  around do |example|
    original_adapter = ActiveJob::Base.queue_adapter
    ActiveJob::Base.queue_adapter = :test
    travel_to(Time.utc(2026, 7, 22, 12)) { example.run }
  ensure
    ActiveJob::Base.queue_adapter = original_adapter
  end

  it 'learns an imported card, makes room for a new word, and answers a priority reminder',
     :aggregate_failures do
    sign_in_account
    allow(Net::HTTP).to receive(:new).and_return(http)
    legacy = source.terms.create!(
      phrase: 'KING', meaning: 'король', priority: 2, success_count: 5, learnt_at: 4.days.ago,
      last_reviewed_at: 1.day.ago
    )
    import_words
    expect(legacy.reload).to have_attributes(priority: 7)
    legacy_state = legacy.attributes

    get "#{source_path}/terms", params: { per_page: 25 }
    expect(response).to have_http_status(:ok)
    cards = json_response.fetch(:data).index_by { |card| card.fetch(:phrase) }
    bank = save_manual_translation(cards.fetch('Bank'))
    jon = translate_with_retry([cards.fetch('Jon'), bank, cards.fetch('King')])
    expect(legacy.reload.attributes).to eq(legacy_state)

    owner.update!(learning_threshold: 3)
    first = present_card
    expect(first.fetch(:card)).to include(jon.slice(:id, :meaning), success_count: 0, learnt_at: nil)
    expect(remember(first).fetch(:card)).to include(success_count: 1, learnt_at: nil)

    fill_working_set(first, bank)
    full = present_card
    expect(full.dig(:card, :id)).to eq(jon.fetch(:id))
    expect(full.fetch(:progress)).to include(learning_count: 10, new_count: 12, learnt_count: 1)
    expect(remember(full)).to include(newly_learnt: false, card: a_hash_including(success_count: 2))
    nearly_learnt = present_card(previous_snapshot: full.fetch(:snapshot))
    expect(remember(nearly_learnt)).to include(newly_learnt: true, card: a_hash_including(success_count: 3))

    replacement = present_card(answered_snapshot: nearly_learnt.fetch(:snapshot))
    expect(replacement.fetch(:card)).to include(phrase: other_words[11].capitalize, success_count: 0)
    subscription = enable_reminders
    notification = remind(bank)
    expect(recall_from_notification(notification)).to include(
      id: bank.fetch(:id), learnt: false, success_count: 2
    )
    expect(legacy.reload.attributes).to eq(legacy_state)
    expect(http).to have_received(:request).with(instance_of(Net::HTTP::Post)).twice
  end

  def sign_in_account
    host! 'api.example.test'
    https!
    post '/api/v1/sessions', params: { session: { email: owner.email, password: owner.password } }, as: :json
    expect(response).to have_http_status(:ok)
  end

  def import_words
    counts = { 'king' => 5, 'jon' => 4, 'bank' => 3 }.merge(other_words.index_with { 1 })
    frequencies = counts.map { |key, occurrences| { key:, occurrences: } }
    import_path = '/api/v1/text_imports'
    post import_path, params: { source_id: source.id, frequencies: }, as: :json
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(id: source.id, terms_count: 23)
    expect(source.terms.pluck(:phrase, :priority).to_h.transform_keys { |phrase| Term.phrase_key(phrase) }).to eq(counts.merge('king' => 7))
  end

  def save_manual_translation(card)
    patch "/api/v1/terms/#{card.fetch(:id)}", params: {
      term: { meaning: 'банк' }
    }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(id: card.fetch(:id), meaning: 'банк')
    json_response
  end

  def translate_with_retry(cards)
    patch '/api/v1/current_user', params: { user: { translation_language: 'uk' } }, as: :json
    expect(response).to have_http_status(:ok)
    allow(http).to receive(:request).with(instance_of(Net::HTTP::Get))
      .and_yield(provider_response(object: 'list', data: [{ object: 'model', id: 'openai/gpt-oss-20b' }]))
    post '/api/v1/ai_provider_keys',
         params: { api_key: 'test-provider-key', expected_user_id: owner.id, provider: 'groq',
                   name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL }, as: :json
    expect(response).to have_http_status(:created)
    expect(json_response).to include(provider: 'groq', connected: true)
    expect(http).not_to have_received(:request).with(instance_of(Net::HTTP::Post))

    selection = cards.map { |card| card.slice(:id, :phrase) }
    params = { cards: selection, expected_user_id: owner.id, provider_key_id: json_response.fetch(:id),
               model: TranslationProvider::DEFAULT_MODEL }
    allow(http).to receive(:request).with(instance_of(Net::HTTP::Post)).and_raise(Net::ReadTimeout)
    expect do
      post "#{source_path}/translate", params:, as: :json
    end.not_to change { source.terms.where(id: cards.pluck(:id)).order(:id).map(&:attributes) }
    expect(response).to have_http_status(:service_unavailable)
    expect(response.headers['Translation-Error']).to eq('provider')
    expect(json_response).to eq(errors: ['Groq could not be reached. Try translating again.'])
    expect(http).to have_received(:request).with(instance_of(Net::HTTP::Post)).once

    completion = provider_completion(cards.pluck(:id).zip(['Джон', 'банк', 'король']))
    allow(http).to receive(:request).with(instance_of(Net::HTTP::Post)).and_yield(completion)
    post "#{source_path}/translate", params:, as: :json
    expect(response).to have_http_status(:ok)
    results = json_response.fetch(:results)
    expect(results).to match([
      a_hash_including(outcome: 'applied', card: a_hash_including(meaning: 'Джон')),
      a_hash_including(outcome: 'applied', card: a_hash_including(meaning: 'банк')),
      a_hash_including(outcome: 'applied', card: a_hash_including(meaning: 'король'))
    ])
    results.first.fetch(:card)
  end

  def provider_completion(translations)
    content = { translations: translations.map { |id, translation| { id:, translation: } } }.to_json
    provider_response(model: 'openai/gpt-oss-20b', choices: [{
      index: 0, finish_reason: 'stop', message: { role: 'assistant', content: }
    }])
  end

  def provider_response(body)
    result = Net::HTTPOK.new('1.1', '200', 'OK')
    result['Content-Type'] = 'application/json'
    allow(result).to receive(:read_body).and_yield(body.to_json)
    result
  end

  def present_card(**context)
    post "#{source_path}/practice", params: context, as: :json
    expect(response).to have_http_status(:ok)
    json_response
  end

  def remember(presentation)
    post "#{source_path}/terms/#{presentation.dig(:card, :id)}/recall",
         params: { snapshot: presentation.fetch(:snapshot), answer: 'remember' }, as: :json
    expect(response).to have_http_status(:ok)
    json_response
  end

  def fill_working_set(previous, bank)
    expected = ['Bank', *other_words.last(8).reverse.map(&:capitalize)]
    shown = expected.map do
      travel 1.second
      presentation = present_card(answered_snapshot: previous.fetch(:snapshot))
      previous = presentation
      remember(presentation)
      presentation.fetch(:card)
    end
    expect(shown.pluck(:phrase)).to eq(expected)
    expect(shown.first).to include(bank.slice(:id, :meaning), observed_frequency: 3)
  end

  def enable_reminders
    device = attributes_for(:push_subscription)
    subscription = { endpoint: device.fetch(:endpoint), keys: device.slice(:p256dh, :auth) }
    post '/api/v1/push_subscriptions', params: { subscription: }, as: :json
    expect(response).to have_http_status(:created)
    subscription
  end

  def remind(card)
    messages = []
    allow(WebPushConfig).to receive(:vapid).and_return({})
    allow(WebPush).to receive(:payload_send) { |message:, **| messages << JSON.parse(message, symbolize_names: true) }
    expect do
      2.times { perform_enqueued_jobs { MinuteTermPushJob.perform_now } }
    end.not_to change { source.terms.sum(:success_count) }
    payload = messages.sole
    expect(payload).to include(term_id: card.fetch(:id), body: "#{card.fetch(:phrase)} - #{card.fetch(:meaning)}")
    expect(payload).not_to have_key(:actions)
    expect(Rack::Utils.parse_query(URI.parse(payload.fetch(:url)).query)).to include('term_id' => card.fetch(:id).to_s)
    payload
  end

  def recall_from_notification(notification)
    post "/api/v1/terms/#{notification.fetch(:term_id)}/mark_learnt",
         params: { answer: 'remember' }, as: :json
    expect(response).to have_http_status(:ok)
    json_response
  end
end
