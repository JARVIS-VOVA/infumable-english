# frozen_string_literal: true

RSpec.describe 'Source terms pagination', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'My dictionary') }
  let(:source_path) { "/api/v1/sources/#{source.id}" }

  before do
    host! 'api.example.test'
    https!
    post '/api/v1/sessions', params: { session: { email: owner.email, password: owner.password } }, as: :json
  end

  it 'limits each page and preserves source order across a priority and phrase tie', :aggregate_failures do
    first = create_term(phrase: 'zebra', priority: 8)
    second = create_term(phrase: 'ant', priority: 7)
    same_phrase = Array.new(9) { create_term(phrase: 'bank', priority: 7) }
    last = create_term(phrase: 'apple', priority: 6)
    create_term(phrase: 'known', priority: 9, learnt_at: 1.day.ago)
    other_source = owner.sources.create!(title: 'Another dictionary')
    other_source.terms.create!(phrase: 'another word', priority: 9)

    get "#{source_path}/terms", params: { page: 1, per_page: 100, limit: 100, learnt: false }

    expect(response).to have_http_status(:ok)
    expect(json_response[:data].pluck(:id)).to eq([first.id, second.id, *same_phrase.first(8).map(&:id)])
    expect(json_response[:meta]).to eq(
      current_page: 1, next_page: 2, prev_page: nil, total_pages: 2, total_count: 12, per_page: 10
    )

    get "#{source_path}/terms", params: { page: 2, per_page: 1, limit: 1, learnt: false }

    expect(json_response[:data].pluck(:id)).to eq([same_phrase.last.id, last.id])
    expect(json_response[:meta]).to eq(
      current_page: 2, next_page: nil, prev_page: 1, total_pages: 2, total_count: 12, per_page: 10
    )
  end

  it 'keeps meanings and learning state on separate cards for the same phrase', :aggregate_failures do
    card = create_term(phrase: 'Bank', meaning: 'банк', learning_score: 2)
    alternate = create_term(phrase: 'Bank', meaning: 'берег', learning_score: 3,
                            learnt_at: 1.day.ago, next_review_at: 2.days.from_now)
    other_source = owner.sources.create!(title: 'Polish dictionary', target_language: 'pl')
    other_card = other_source.terms.create!(phrase: 'BANK', meaning: 'brzeg', learning_score: 1,
                                          next_review_at: 5.minutes.from_now)

    get "#{source_path}/terms"

    expect(json_response[:data]).to contain_exactly(
      a_hash_including(id: card.id, source_id: source.id, meaning: 'банк', learning_score: 2, learnt_at: nil),
      a_hash_including(id: alternate.id, source_id: source.id, meaning: 'берег', learning_score: 3,
                       learnt_at: alternate.learnt_at.as_json, next_review_at: alternate.next_review_at.as_json)
    )
    snapshot = json_response.fetch(:data).find { |entry| entry[:id] == card.id }.fetch(:learning_snapshot)

    expect do
      post "#{source_path}/terms/#{card.id}/recall",
           params: { answer: 'remember', snapshot: snapshot, action_id: SecureRandom.uuid }, as: :json
    end.not_to change { [alternate.reload.attributes, other_card.reload.attributes] }
    expect(response).to have_http_status(:ok)
    expect(json_response[:card]).to include(id: card.id, source_id: source.id, meaning: 'банк', learning_score: 3,
                                           learnt_at: be_present, next_review_at: be_present)

    get "/api/v1/sources/#{other_source.id}/terms"

    expect(json_response[:data]).to contain_exactly(
      a_hash_including(id: other_card.id, source_id: other_source.id, meaning: 'brzeg', learning_score: 1,
                       learnt_at: nil, next_review_at: other_card.next_review_at.as_json)
    )
  end

  it 'keeps automatic results available for practice and marked after an equivalent or phrase-only edit', :aggregate_failures do
    card = create_term(phrase: 'Bank')
    translate_card(card, 'café')
    term_path = "/api/v1/terms/#{card.id}"

    get "#{source_path}/terms"
    expect(json_response.fetch(:data).sole).to include(automatic_translation: true, meaning: 'café', content_version: 1)

    get '/api/v1/terms', params: { source_id: source.id }
    expect(json_response.fetch(:data).sole).to include(automatic_translation: true)

    post "#{source_path}/practice", as: :json
    scheduled = json_response.fetch(:card)
    expect(scheduled).to include(id: card.id, automatic_translation: true, next_review_at: be_present)

    patch term_path, params: { term: { phrase: 'Bank', meaning: "  cafe\u0301  " }, expected_content_version: 1 }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(automatic_translation: true, content_version: 1, next_review_at: scheduled[:next_review_at])

    patch term_path, params: { term: { phrase: 'River bank' }, expected_content_version: 1 }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(automatic_translation: true, content_version: 2)
  end

  it 'unmarks replaced and cleared definitions and keeps recreated cards available for practice', :aggregate_failures do
    replaced = create_term(phrase: 'Bank')
    cleared = create_term(phrase: 'Shore')
    translate_card(replaced, 'банк')
    translate_card(cleared, 'берег')

    patch "/api/v1/terms/#{replaced.id}", params: { term: { meaning: 'установа', automatic_translation: true } }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(meaning: 'установа', automatic_translation: false, content_version: 2)

    patch "/api/v1/terms/#{cleared.id}", params: { term: { meaning: '' } }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(meaning: nil, automatic_translation: false, content_version: 2)

    delete "/api/v1/terms/#{replaced.id}"
    expect(response).to have_http_status(:ok)
    post '/api/v1/terms', params: { terms: [{ source_id: source.id, phrase: 'Bank', automatic_translation: true }] }, as: :json
    expect(response).to have_http_status(:created)
    reimport = json_response.sole
    expect(reimport).to include(meaning: nil, automatic_translation: false, content_version: 0)

    presented = Array.new(2) do
      post "#{source_path}/practice", as: :json
      json_response.fetch(:card)
    end
    expect(presented).to contain_exactly(
      a_hash_including(id: reimport.fetch(:id), meaning: nil, automatic_translation: false),
      a_hash_including(id: cleared.id, meaning: nil, automatic_translation: false)
    )
  end

  it 'clamps an out-of-range page after a removal and reports counts for both owner tabs', :aggregate_failures do
    remaining = Array.new(10) { create_term(phrase: 'word') }
    moved = create_term(phrase: 'word')
    snapshot = RecallSnapshot.issue(source: source, term: moved, channel: 'dictionary')
    RecallRules::DEFAULT_THRESHOLD.times do
      post "#{source_path}/terms/#{moved.id}/recall",
           params: { answer: 'remember', snapshot: snapshot, action_id: SecureRandom.uuid }, as: :json
      expect(response).to have_http_status(:ok)
    end

    get source_path

    expect(json_response).to include(terms_count: 11, learnt_count: 1, unlearnt_count: 10, learning_count: 0,
                                     new_count: 10, untranslated_count: 11)

    get "#{source_path}/terms", params: { page: 2, learnt: false }

    expect(json_response[:meta]).to include(current_page: 1, total_pages: 1, total_count: 10)
    expect(json_response[:data].pluck(:id)).to eq(remaining.map(&:id))

    get "#{source_path}/terms", params: { page: 99_999, learnt: true }

    expect(json_response[:meta]).to include(current_page: 1, total_pages: 1, total_count: 1)
    expect(json_response[:data]).to match([a_hash_including(id: moved.id, learnt: true)])

    delete "/api/v1/terms/#{moved.id}", as: :json
    expect(response).to have_http_status(:ok)
    get "#{source_path}/terms", params: { page: 2, learnt: true }

    expect(json_response[:meta]).to include(current_page: 1, total_pages: 1, total_count: 0)
    expect(json_response[:data]).to be_empty
  end

  it 'reports learning, review and translation counts independently', :aggregate_failures do
    owner.update!(notification_time_zone: 'America/Los_Angeles')
    travel_to Time.utc(2026, 11, 18, 23) do
      create_term(phrase: 'known', learnt_at: 1.day.ago, next_review_at: 1.hour.ago)
      create_term(phrase: 'future', meaning: "\u00A0translation\u202F", learnt_at: 1.day.ago,
                  next_review_at: Time.utc(2026, 11, 19, 8))
      create_term(phrase: 'started', meaning: 'translation', next_review_at: Time.utc(2026, 11, 19, 7, 59))
      untouched = create_term(phrase: 'untouched')
      legacy_meaning = "\u00A0\u202F\t"
      Term.where(id: untouched.id).update_all(['meaning = ?', legacy_meaning])
      expect(untouched.reload.meaning).to eq(legacy_meaning)

      get source_path

      expect(response).to have_http_status(:ok)
      expect(json_response).to include(terms_count: 4, learnt_count: 2, unlearnt_count: 2, learning_count: 1,
                                       new_count: 1, review_today_count: 2, untranslated_count: 2)
    end
  end

  it 'updates recipient source progress when an exact match becomes learnt', :aggregate_failures do
    card = create_term(phrase: 'Bank', meaning: 'берег', learning_score: 2, learning_threshold: 3)
    create_term(phrase: 'Known', meaning: 'відомий', learnt_at: 1.day.ago)
    recipient = owner.sources.create!(title: 'Matching dictionary')
    recipient_path = "/api/v1/sources/#{recipient.id}"
    match = recipient.terms.create!(
      phrase: 'BANK', meaning: 'берег', last_reviewed_at: Time.current, next_review_at: 5.minutes.from_now
    )
    recipient.terms.create!(phrase: 'Work', meaning: 'праця', next_review_at: 5.minutes.from_now)
    recipient.terms.create!(phrase: 'Bank', meaning: 'банк')

    get recipient_path
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(
      terms_count: 3, learnt_count: 0, unlearnt_count: 3, learning_count: 2, new_count: 1
    )

    get "#{source_path}/terms", params: { learnt: false }
    snapshot = json_response.fetch(:data).sole.fetch(:learning_snapshot)
    post "#{source_path}/terms/#{card.id}/recall",
         params: { answer: 'remember', snapshot: snapshot, action_id: SecureRandom.uuid }, as: :json
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(newly_learnt: true)

    get recipient_path
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(
      terms_count: 3, learnt_count: 1, unlearnt_count: 2, learning_count: 1, new_count: 1
    )
    expect(match.reload).to have_attributes(learnt: true, success_count: 0)
    expect(recipient.learning_actions).to be_empty
  end

  it 'returns zero for all counts in an empty source' do
    get source_path

    expect(json_response).to include(terms_count: 0, learnt_count: 0, unlearnt_count: 0, learning_count: 0,
                                     new_count: 0, review_today_count: 0, untranslated_count: 0)
  end

  it 'uses the first page for malformed pagination parameters', :aggregate_failures do
    get "#{source_path}/terms", params: { page: ['invalid'], per_page: -1, limit: -1 }

    expect(response).to have_http_status(:ok)
    expect(json_response[:meta]).to include(current_page: 1, per_page: 10)
  end

  def create_term(**attributes)
    source.terms.create!(**attributes)
  end

  def translate_card(card, meaning)
    source.update!(target_language: 'uk')
    snapshot = TranslationBatch.capture(source: source, term_ids: [card.id])
    TranslationBatch.new(source: source, snapshot: snapshot).call { { card.id => meaning } }
  end
end
