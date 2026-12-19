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

  it 'limits each page and orders by priority followed by creation time', :aggregate_failures do
    first = create_term(phrase: 'zebra', priority: 8)
    created_at = Time.utc(2026, 12, 1)
    second = create_term(phrase: 'ant', priority: 7, created_at:)
    same_phrase = Array.new(19) do |index|
      create_term(phrase: 'bank', priority: 7, created_at: created_at + (index / 2).seconds)
    end
    last = create_term(phrase: 'apple', priority: 6)
    create_term(phrase: 'known', priority: 9, learnt_at: 1.day.ago)
    other_source = owner.sources.create!(title: 'Another dictionary')
    other_source.terms.create!(phrase: 'another word', priority: 9)

    get "#{source_path}/terms", params: { page: 1, per_page: 100, limit: 100, learnt: false }

    expect(response).to have_http_status(:ok)
    ordered_same_phrase = same_phrase.sort_by { |term| [term.created_at, term.id] }.reverse
    expect(json_response[:data].pluck(:id)).to eq([first.id, *ordered_same_phrase.map(&:id)])
    expect(json_response[:meta]).to eq(
      current_page: 1, next_page: 2, prev_page: nil, total_pages: 2, total_count: 22, per_page: 20
    )

    get "#{source_path}/terms", params: { page: 2, per_page: 1, limit: 1, learnt: false }

    expect(json_response[:data].pluck(:id)).to eq([second.id, last.id])
    expect(json_response[:meta]).to eq(
      current_page: 2, next_page: nil, prev_page: 1, total_pages: 2, total_count: 22, per_page: 20
    )
  end

  it 'keeps meanings and learning state on separate cards for the same phrase', :aggregate_failures do
    card = create_term(phrase: 'Bank', meaning: 'банк', success_count: 2)
    alternate = create_term(phrase: 'Bank', meaning: 'берег', success_count: 3,
                            learnt_at: 1.day.ago, last_reviewed_at: 2.days.from_now)
    other_source = owner.sources.create!(title: 'Polish dictionary')
    other_card = other_source.terms.create!(phrase: 'BANK', meaning: 'brzeg', success_count: 1,
                                          last_reviewed_at: 5.minutes.from_now)

    get "#{source_path}/terms"

    expect(json_response[:data]).to contain_exactly(
      a_hash_including(id: card.id, source_id: source.id, meaning: 'банк', success_count: 2, learnt_at: nil),
      a_hash_including(id: alternate.id, source_id: source.id, meaning: 'берег', success_count: 3,
                       learnt_at: alternate.learnt_at.as_json, last_reviewed_at: alternate.last_reviewed_at.as_json)
    )
    snapshot = json_response.fetch(:data).find { |entry| entry[:id] == card.id }.fetch(:learning_snapshot)

    expect do
      post "#{source_path}/terms/#{card.id}/recall",
           params: { answer: 'remember', snapshot: snapshot, action_id: SecureRandom.uuid }, as: :json
    end.not_to change { [alternate.reload.attributes, other_card.reload.attributes] }
    expect(response).to have_http_status(:ok)
    expect(json_response[:card]).to include(id: card.id, source_id: source.id, meaning: 'банк', success_count: 3,
                                           learnt_at: be_present, last_reviewed_at: be_present)

    get "/api/v1/sources/#{other_source.id}/terms"

    expect(json_response[:data]).to contain_exactly(
      a_hash_including(id: other_card.id, source_id: other_source.id, meaning: 'brzeg', success_count: 1,
                       learnt_at: nil, last_reviewed_at: other_card.last_reviewed_at.as_json)
    )
  end

  it 'marks a dictionary card learnt immediately when the owner already knows it', :aggregate_failures do
    card = create_term(phrase: 'Known word', success_count: 0)
    get "#{source_path}/terms"
    snapshot = json_response.fetch(:data).sole.fetch(:learning_snapshot)

    post "#{source_path}/terms/#{card.id}/recall",
         params: { answer: 'already_know', snapshot:, action_id: SecureRandom.uuid }, as: :json

    expect(response).to have_http_status(:ok)
    expect(json_response[:card]).to include(id: card.id, success_count: owner.learning_threshold,
                                           learnt_at: be_present, last_reviewed_at: be_present)
    expect(json_response[:newly_learnt]).to be(true)
  end

  it 'keeps translated definitions available after an equivalent or phrase-only edit', :aggregate_failures do
    card = create_term(phrase: 'Bank')
    translate_card(card, 'café')
    term_path = "/api/v1/terms/#{card.id}"

    get "#{source_path}/terms"
    expect(json_response.fetch(:data).sole).to include(meaning: 'café')

    get '/api/v1/terms', params: { source_id: source.id }
    expect(json_response.fetch(:data).sole).to include(meaning: 'café')

    post "#{source_path}/practice", as: :json
    scheduled = json_response.fetch(:card)
    expect(scheduled).to include(id: card.id, last_reviewed_at: nil)

    patch term_path, params: { term: { phrase: 'Bank', meaning: "  cafe\u0301  " } }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(last_reviewed_at: scheduled[:last_reviewed_at])

    patch term_path, params: { term: { phrase: 'River bank' } }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(phrase: 'River bank')
  end

  it 'supports editing and clearing definitions and keeps recreated cards available for practice', :aggregate_failures do
    replaced = create_term(phrase: 'Bank')
    cleared = create_term(phrase: 'Shore')
    translate_card(replaced, 'банк')
    translate_card(cleared, 'берег')

    patch "/api/v1/terms/#{replaced.id}", params: { term: { meaning: 'установа' } }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(meaning: 'установа')

    patch "/api/v1/terms/#{cleared.id}", params: { term: { meaning: '' } }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(meaning: nil)

    delete "/api/v1/terms/#{replaced.id}"
    expect(response).to have_http_status(:ok)
    post '/api/v1/terms', params: { terms: [{ source_id: source.id, phrase: 'Bank' }] }, as: :json
    expect(response).to have_http_status(:created)
    reimport = json_response.sole
    expect(reimport).to include(meaning: nil)

    presented = Array.new(2) do
      post "#{source_path}/practice", as: :json
      presentation = json_response
      card = presentation.fetch(:card)
      post "#{source_path}/terms/#{card.fetch(:id)}/recall",
           params: { snapshot: presentation.fetch(:snapshot), answer: 'remember' }, as: :json
      card
    end
    expect(presented).to contain_exactly(
      a_hash_including(id: reimport.fetch(:id), meaning: nil),
      a_hash_including(id: cleared.id, meaning: nil)
    )
  end

  it 'clamps an out-of-range page after a removal and reports counts for both owner tabs', :aggregate_failures do
    remaining = Array.new(10) { create_term(phrase: 'word') }
    moved = create_term(phrase: 'word')
    snapshot = RecallSnapshot.issue(source: source, term: moved, channel: 'dictionary')
    owner.learning_threshold.times do
      post "#{source_path}/terms/#{moved.id}/recall",
           params: { answer: 'remember', snapshot: snapshot, action_id: SecureRandom.uuid }, as: :json
      expect(response).to have_http_status(:ok)
    end

    get source_path

    expect(json_response).to include(terms_count: 11, learnt_count: 1, unlearnt_count: 10, learning_count: 0,
                                     new_count: 10, untranslated_count: 11)

    get "#{source_path}/terms", params: { page: 2, learnt: false }

    expect(json_response[:meta]).to include(current_page: 1, total_pages: 1, total_count: 10)
    expect(json_response[:data].pluck(:id)).to eq(remaining.map(&:id).reverse)

    get "#{source_path}/terms", params: { page: 99_999, learnt: true }

    expect(json_response[:meta]).to include(current_page: 1, total_pages: 1, total_count: 1)
    expect(json_response[:data]).to match([a_hash_including(id: moved.id, learnt: true)])

    delete "/api/v1/terms/#{moved.id}", as: :json
    expect(response).to have_http_status(:ok)
    get "#{source_path}/terms", params: { page: 2, learnt: true }

    expect(json_response[:meta]).to include(current_page: 1, total_pages: 1, total_count: 0)
    expect(json_response[:data]).to be_empty
  end

  it 'reports learning and translation counts independently', :aggregate_failures do
    owner.update!(time_zone: 'America/Los_Angeles')
    travel_to Time.utc(2026, 11, 18, 23) do
      sign_in(owner)
      create_term(phrase: 'known', learnt_at: 1.day.ago, last_reviewed_at: 1.hour.ago)
      create_term(phrase: 'future', meaning: "\u00A0translation\u202F", learnt_at: 1.day.ago,
                  last_reviewed_at: Time.utc(2026, 11, 19, 8))
      create_term(phrase: 'started', meaning: 'translation', last_reviewed_at: Time.utc(2026, 11, 19, 7, 59))
      untouched = create_term(phrase: 'untouched')
      legacy_meaning = "\u00A0\u202F\t"
      Term.where(id: untouched.id).update_all(['meaning = ?', legacy_meaning])
      expect(untouched.reload.meaning).to eq(legacy_meaning)

      get source_path

      expect(response).to have_http_status(:ok)
      expect(json_response).to include(terms_count: 4, learnt_count: 2, unlearnt_count: 2, learning_count: 1,
                                       new_count: 1, untranslated_count: 2)
    end
  end

  it 'updates recipient source progress when an exact match becomes learnt', :aggregate_failures do
    card = create_term(phrase: 'Bank', meaning: 'берег', success_count: 2)
    create_term(phrase: 'Known', meaning: 'відомий', learnt_at: 1.day.ago)
    recipient = owner.sources.create!(title: 'Matching dictionary')
    recipient_path = "/api/v1/sources/#{recipient.id}"
    match = recipient.terms.create!(
      phrase: 'BANK', meaning: 'берег', last_reviewed_at: Time.current
    )
    recipient.terms.create!(phrase: 'Work', meaning: 'праця', last_reviewed_at: 5.minutes.from_now)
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
  end

  it 'returns zero for all counts in an empty source' do
    get source_path

    expect(json_response).to include(terms_count: 0, learnt_count: 0, unlearnt_count: 0, learning_count: 0,
                                     new_count: 0, untranslated_count: 0)
  end

  it 'filters source terms by search across phrase and meaning case-insensitively', :aggregate_failures do
    phrase_match = create_term(phrase: 'Hola mundo', meaning: 'hello')
    meaning_match = create_term(phrase: 'saludo', meaning: 'HOLA amigo', learnt_at: 1.day.ago)
    create_term(phrase: 'adios', meaning: 'bye')

    get "#{source_path}/terms", params: { search: 'hOlA' }

    expect(response).to have_http_status(:ok)
    expect(json_response[:data].pluck(:id)).to contain_exactly(phrase_match.id, meaning_match.id)
    expect(json_response[:meta]).to include(total_count: 2)

    get "#{source_path}/terms", params: { search: 'hola', learnt: false }

    expect(json_response[:data].pluck(:id)).to contain_exactly(phrase_match.id)
  end

  it 'filters public source terms by search without exposing learning fields' do
    reader = create(:user)
    create_term(phrase: 'Hola mundo', meaning: 'hello')
    create_term(phrase: 'adios', meaning: 'bye')
    post '/api/v1/sessions', params: { session: { email: reader.email, password: reader.password } }, as: :json

    get "#{source_path}/terms", params: { search: 'MUNDO' }

    expect(response).to have_http_status(:ok)
    expect(json_response[:data].pluck(:phrase)).to eq(['Hola mundo'])
    expect(json_response[:data].sole).not_to have_key(:learning_snapshot)
  end

  it 'treats wildcard characters in source term search literally', :aggregate_failures do
    literal = create_term(phrase: '100% done', meaning: 'complete')
    create_term(phrase: '1000 done', meaning: 'complete')
    create_term(phrase: 'under_score', meaning: 'flag')

    get "#{source_path}/terms", params: { search: '%' }
    expect(json_response[:data].pluck(:id)).to eq([literal.id])

    get "#{source_path}/terms", params: { search: '_' }
    expect(json_response[:data].pluck(:phrase)).to eq(['Under_score'])

    get "#{source_path}/terms", params: { search: 'no-match' }
    expect(json_response[:data]).to be_empty

    get "#{source_path}/terms", params: { search: '   ' }
    expect(json_response[:meta]).to include(total_count: 3)
  end

  it 'uses the first page for malformed pagination parameters', :aggregate_failures do
    get "#{source_path}/terms", params: { page: ['invalid'], per_page: -1, limit: -1 }

    expect(response).to have_http_status(:ok)
    expect(json_response[:meta]).to include(current_page: 1, per_page: 20)
  end

  def create_term(**attributes)
    source.terms.create!(**attributes)
  end

  def translate_card(card, meaning)
    owner.update!(translation_language: 'uk')
    snapshot = TranslationBatch.capture(source: source, term_ids: [card.id])
    TranslationBatch.new(source: source, snapshot: snapshot).call { { card.id => meaning } }
  end
end
