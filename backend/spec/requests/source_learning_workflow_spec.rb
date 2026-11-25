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

  around do |example|
    original_adapter = ActiveJob::Base.queue_adapter
    ActiveJob::Base.queue_adapter = :test
    travel_to(Time.utc(2026, 7, 22, 12)) { example.run }
  ensure
    ActiveJob::Base.queue_adapter = original_adapter
  end

  it 'learns an imported card, makes room for a new word, and answers its maintenance reminder',
     :aggregate_failures do
    sign_in_account
    allow(Net::HTTP).to receive(:new).and_return(http)
    legacy = source.terms.create!(
      phrase: 'KING', meaning: 'король', learning_score: 3, success_count: 5, learnt_at: 4.days.ago,
      last_reviewed_at: 1.day.ago, next_review_at: 6.days.from_now, spacing_step: 2
    )
    legacy_state = legacy.attributes
    source.phrase_frequencies.create!(phrase_key: 'king', occurrences: 2)

    import_words
    expect(legacy.reload).to have_attributes(observed_frequency: 7)
    expect(legacy.attributes).to eq(legacy_state)

    get "#{source_path}/terms", params: { per_page: 25 }
    expect(response).to have_http_status(:ok)
    cards = json_response.fetch(:data).index_by { |card| card.fetch(:phrase) }
    bank = save_manual_translation(cards.fetch('Bank'))
    jon = translate_with_retry([cards.fetch('Jon'), bank, cards.fetch('KING')])
    expect(legacy.reload.attributes).to eq(legacy_state)

    first = present_card
    expect(first.fetch(:card)).to include(jon.slice(:id, :meaning, :automatic_translation), learning_score: 0,
                                          success_count: 0, learnt_at: nil, next_review_at: 5.minutes.from_now.as_json)
    expect(source.learning_actions).to be_empty
    first_receipt = remember(first)
    expect(first_receipt.fetch(:card)).to include(learning_score: 1, success_count: 1, learnt_at: nil)
    expect(remember(first)).to eq(first_receipt)
    expect(source.learning_actions.count).to eq(1)

    travel 5.minutes
    second = present_card(answered_snapshot: first.fetch(:snapshot))
    expect(second.dig(:card, :id)).to eq(jon.fetch(:id))
    expect(remember(second).fetch(:card)).to include(learning_score: 2, success_count: 2, learnt_at: nil,
                                                    next_review_at: 5.minutes.from_now.as_json)

    fill_working_set(second, bank)
    full = present_card
    expect(full.dig(:card, :id)).to eq(jon.fetch(:id))
    expect(full.fetch(:progress)).to include(learning_count: 20, new_count: 2, learnt_count: 1)

    travel_to Time.iso8601(full.dig(:card, :next_review_at))
    third = present_card
    expect(third.dig(:card, :id)).to eq(jon.fetch(:id))
    learnt_at = Time.current
    maintenance_at = 1.day.from_now
    learnt_term = source.terms.find(jon.fetch(:id))
    expect(remember(third)).to include(newly_learnt: true, card: a_hash_including(
      learning_score: 3, success_count: 3, learnt_at: learnt_at.as_json, next_review_at: maintenance_at.as_json
    ))
    expect(learnt_term.reload).to have_attributes(learnt_at:, next_review_at: maintenance_at)

    replacement = present_card(answered_snapshot: third.fetch(:snapshot))
    expect(replacement.fetch(:card)).to include(phrase: 'Rock', meaning: nil, learning_score: 0)
    get source_path
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(terms_count: 23, learnt_count: 2, unlearnt_count: 21,
                                     learning_count: 20, new_count: 1, untranslated_count: 20)

    subscription = enable_reminders
    travel_to maintenance_at - 1.second
    # NOTE: Review the working set so the first long review is the only card due for this reminder.
    20.times { remember(present_card) }
    travel_to maintenance_at
    review = remind(jon)
    receipt = answer_reminder(review, subscription)
    expect(receipt).to include(newly_learnt: false, card: a_hash_including(
      id: jon.fetch(:id), learning_score: 3, success_count: 4,
      learnt_at: learnt_at.as_json, next_review_at: 3.days.from_now.as_json
    ))
    expect { expect(answer_reminder(review, subscription)).to eq(receipt) }
      .not_to change { source.learning_actions.count }
    expect(learnt_term.reload).to have_attributes(
      learnt_at:, learning_score: 3, success_count: 4, next_review_at: 3.days.from_now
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
    preview = json_response
    expect(preview.fetch(:words).first).to include(
      key: 'king', existing: true, added_occurrences: 5, total_occurrences: 7
    )

    confirmation_path = "#{import_path}/#{preview.fetch(:id)}/confirm"
    expect do
      post confirmation_path, params: { selected_keys: %w[jon absent] }, as: :json
    end.not_to change { [source.terms.count, source.phrase_frequencies.pluck(:phrase_key, :occurrences)] }
    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response).to eq(errors: ['Select words from this preview.'])

    2.times do
      post confirmation_path, params: { selected_keys: counts.keys }, as: :json
      expect(response).to have_http_status(:ok)
      expect(json_response).to include(id: source.id, terms_count: 23)
      expect(source.phrase_frequencies.pluck(:phrase_key, :occurrences).to_h).to eq(counts.merge('king' => 7))
    end
  end

  def save_manual_translation(card)
    patch "/api/v1/terms/#{card.fetch(:id)}", params: {
      term: { meaning: 'банк' }, expected_content_version: card.fetch(:content_version)
    }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(id: card.fetch(:id), meaning: 'банк', automatic_translation: false)
    json_response
  end

  def translate_with_retry(cards)
    patch source_path, params: { source: { target_language: 'uk' } }, as: :json
    expect(response).to have_http_status(:accepted)
    allow(http).to receive(:request).with(instance_of(Net::HTTP::Get))
      .and_yield(provider_response(object: 'list', data: [{ object: 'model', id: 'openai/gpt-oss-20b' }]))
    put '/api/v1/translation_provider_keys/groq', params: { api_key: 'test-provider-key', expected_user_id: owner.id },
                                                 as: :json
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(provider: 'groq', connected: true)
    expect(http).not_to have_received(:request).with(instance_of(Net::HTTP::Post))

    selection = cards.map { |card| card.slice(:id, :phrase) }
    params = { cards: selection, expected_user_id: owner.id, provider: 'groq' }
    allow(http).to receive(:request).with(instance_of(Net::HTTP::Post)).and_raise(Net::ReadTimeout)
    expect do
      post "#{source_path}/translate", params:, as: :json
    end.not_to change { source.terms.where(id: cards.pluck(:id)).order(:id).map(&:attributes) }
    expect(response).to have_http_status(:service_unavailable)
    expect(response.headers['Translation-Error']).to eq('provider')
    expect(json_response).to eq(errors: ['Groq could not be reached. Try translating again.'])
    expect(http).to have_received(:request).with(instance_of(Net::HTTP::Post)).once

    completion = provider_completion(cards.pluck(:id).zip(['Джон', 'берег', 'монарх']))
    allow(http).to receive(:request).with(instance_of(Net::HTTP::Post)).and_yield(completion)
    post "#{source_path}/translate", params:, as: :json
    expect(response).to have_http_status(:ok)
    results = json_response.fetch(:results)
    expect(results).to match([
      a_hash_including(outcome: 'applied', card: a_hash_including(meaning: 'Джон', automatic_translation: true)),
      a_hash_including(outcome: 'skipped', card: a_hash_including(meaning: 'банк', automatic_translation: false)),
      a_hash_including(outcome: 'skipped', card: a_hash_including(meaning: 'король'))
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
    expected = ['Bank', *other_words.first(18).map(&:capitalize)]
    shown = expected.map do
      travel 1.second
      presentation = present_card(answered_snapshot: previous.fetch(:snapshot))
      previous = presentation
      remember(presentation)
      presentation.fetch(:card)
    end
    expect(shown.pluck(:phrase)).to eq(expected)
    expect(shown.first).to include(bank.slice(:id, :meaning, :automatic_translation), observed_frequency: 3)
  end

  def enable_reminders
    patch source_path, params: { source: { push_enabled: true } }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(push_enabled: true)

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
      2.times { perform_enqueued_jobs { HourlyTermPushJob.perform_now } }
    end.not_to change { source.learning_actions.count }
    payload = messages.sole
    expect(payload).to include(term_id: card.fetch(:id), body: card.fetch(:phrase))
    expect(payload.fetch(:actions).pluck(:action)).to eq(%w[remember forgot])
    expect(source.terms.find(card.fetch(:id)).last_notified_at).to eq(Time.current)
    Rack::Utils.parse_query(URI.parse(payload.fetch(:url)).query)
  end

  def answer_reminder(review, subscription)
    post "/api/v1/push_reviews/#{review.fetch('push_review')}/answer",
         params: { term_id: review.fetch('term_id'), answer: 'remember', subscription: }, as: :json
    expect(response).to have_http_status(:ok)
    json_response
  end
end
