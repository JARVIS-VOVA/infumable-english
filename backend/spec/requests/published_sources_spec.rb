# frozen_string_literal: true

RSpec.describe 'Published dictionaries', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:author) { create(:user, password: 'password123') }
  let(:reader) { create(:user, password: 'password123') }
  let(:source) { Source.create!(user: author, title: 'Shared dictionary') }
  let(:source_path) { "/api/v1/sources/#{source.id}" }

  it 'returns the detail progress for each owned source, including empty sources', :aggregate_failures do
    source.terms.create!(phrase: 'Bank', meaning: 'банк', learnt_at: Time.current)
    source.terms.create!(phrase: 'Lake', meaning: 'озеро', last_reviewed_at: Time.current)
    source.terms.create!(phrase: 'River')
    empty_source = author.sources.create!(title: 'Empty dictionary')
    reader.sources.create!(title: 'Other dictionary')
    browser = signed_in_session(author)

    browser.get source_path
    keys = %i[terms_count learnt_count learning_count new_count unlearnt_count untranslated_count]
    details = json_response(browser.response).slice(*keys)
    expect(details).to eq(terms_count: 3, learnt_count: 1, learning_count: 1, new_count: 1, unlearnt_count: 2, untranslated_count: 1)

    browser.get '/api/v1/sources'
    expect(browser.response).to have_http_status(:ok)
    rows = json_response(browser.response).fetch(:data).index_by { |row| row.fetch(:id) }
    expect(rows.keys).to contain_exactly(source.id, empty_source.id)
    expect(rows.fetch(source.id).slice(*keys)).to eq(details)
    expect(rows.fetch(empty_source.id).slice(*keys)).to eq(keys.index_with(0))
    expect(rows.fetch(source.id)).not_to have_key(:reset_progress_snapshot)
  end

  it 'rejects copying an owned public source' do
    browser = signed_in_session(author)
    path = "#{source_path}/clone"

    expect { browser.post path, as: :json }.not_to change { author.sources.count }
    expect(browser.response).to have_http_status(:unprocessable_content)
    expect(json_response(browser.response)).to eq(errors: ['You already own this source.'])
  end

  it 'returns the same cards to both accounts with learning fields only for the author', :aggregate_failures do
    learnt_at = Time.utc(2026, 11, 18, 10)
    learnt = source.terms.create!(phrase: 'Bank', meaning: 'банк', priority: 7,
                                 learnt_at: learnt_at)
    unlearnt = source.terms.create!(phrase: 'bank', meaning: 'берег', priority: 7)
    SourceProcessor.new(text: 'bank BANK', source_id: source.id).call

    author_session = signed_in_session(author)
    author_session.get source_path

    expect(author_session.response).to have_http_status(:ok)
    expect(author_session.response.headers['Cache-Control']).to include('no-store')
    author_details = json_response(author_session.response)
    expect(author_details).to include(terms_count: 2, learnt_count: 1, unlearnt_count: 1)
    expect(author_details).not_to have_key(:terms)

    author_session.get "#{source_path}/terms"
    expect(author_session.response.headers['Cache-Control']).to include('no-store')
    expect(json_response(author_session.response)[:data]).to match([
      a_hash_including(id: unlearnt.id, learnt: false, learnt_at: nil, observed_frequency: 9),
      a_hash_including(id: learnt.id, learnt: true, learnt_at: learnt_at.as_json, observed_frequency: 9)
    ])

    reader_session = signed_in_session(reader)
    reader_session.get source_path
    response = reader_session.response

    expect(response).to have_http_status(:ok)
    expect(response.headers['Cache-Control']).to include('no-store')
    public_details = {
      id: source.id, title: source.title, description: source.description, user_id: author.id,
      created_at: source.created_at.as_json, author_username: author.username, terms_count: 2
    }
    expect(json_response(response)).to eq(public_details)

    reader_session.get '/api/v1/sources/public'
    expect(reader_session.response).to have_http_status(:ok)
    expect(reader_session.response.headers['Cache-Control']).to include('no-store')
    expect(json_response(reader_session.response).fetch(:data)).to eq([public_details])

    reader_session.patch source_path, params: { source: { title: 'Changed without ownership' } }, as: :json
    expect(reader_session.response).to have_http_status(:not_found)
    expect(source.reload.title).to eq('Shared dictionary')

    reader_session.get "#{source_path}/terms"
    expect(reader_session.response).to have_http_status(:ok)
    expect(reader_session.response.headers['Cache-Control']).to include('no-store')
    expect(json_response(reader_session.response)).to include(
      data: [
        { id: unlearnt.id, phrase: 'Bank', meaning: 'берег', priority: 9, source_id: source.id, observed_frequency: 9 },
        { id: learnt.id, phrase: 'Bank', meaning: 'банк', priority: 9, source_id: source.id, observed_frequency: 9 }
      ],
      meta: { current_page: 1, next_page: nil, prev_page: nil, total_pages: 1, total_count: 2, per_page: 20 }
    )
  end

  it 'keeps private changes and provider connections scoped to their accounts', :aggregate_failures do
    author.update!(translation_language: 'uk')
    card = source.terms.create!(phrase: 'bank')
    snapshot = TranslationBatch.capture(source: source, term_ids: [card.id])
    outcomes = TranslationBatch.new(source: source, snapshot: snapshot).call { { card.id => 'банк' } }
    expect(outcomes).to eq(card.id => :applied)
    card.reload.update!(learnt_at: 1.day.ago, success_count: 3)
    author_session = signed_in_session(author)
    reader_session = signed_in_session(reader)
    reader_session.get source_path
    expect(reader_session.response).to have_http_status(:ok)
    before_changes = json_response(reader_session.response)

    author.ai_provider_keys.create!(provider: 'groq', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: 'fake-author-key-for-testing')
    reader.ai_provider_keys.create!(provider: 'openrouter', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: 'fake-reader-key-for-testing')
    reader_session.get source_path
    expect(reader_session.response).to have_http_status(:ok)
    expect(json_response(reader_session.response)).to eq(before_changes)

    reader_session.get '/api/v1/sources/public'
    expect(json_response(reader_session.response).fetch(:data)).to eq([before_changes])

    reader_session.get "#{source_path}/terms", params: { learnt: false }
    expect(reader_session.response).to have_http_status(:ok)
    expect(json_response(reader_session.response).fetch(:data)).to eq([
      { id: card.id, phrase: 'Bank', meaning: 'банк', priority: card.priority, source_id: source.id, observed_frequency: 1 }
    ])

    author_session.get "/api/v1/terms/#{card.id}"
    expect(json_response(author_session.response)).to include(meaning: 'банк')

    reader_session.post "#{source_path}/clone", as: :json
    expect(reader_session.response).to have_http_status(:created)
    copy = json_response(reader_session.response)
    expect(copy.keys).to match_array(before_changes.keys + %i[updated_at terms])
    expect(copy).to include(user_id: reader.id)
    expect(copy.fetch(:terms).sole).to include(phrase: 'Bank', meaning: 'банк',
                                              learnt: false, success_count: 0)

    provider_path = '/api/v1/ai_provider_keys'
    reader_session.get provider_path, params: { expected_user_id: author.id }
    expect(reader_session.response).to have_http_status(:conflict)

    reader_session.get provider_path, params: { expected_user_id: reader.id }
    expect(reader_session.response).to have_http_status(:ok)
    expect(json_response(reader_session.response)).to contain_exactly(
      a_hash_including(provider: 'openrouter', connected: true)
    )

    author_session.get provider_path, params: { expected_user_id: author.id }
    expect(author_session.response).to have_http_status(:ok)
    expect(json_response(author_session.response)).to contain_exactly(
      a_hash_including(provider: 'groq', connected: true)
    )
  end

  it 'paginates all published cards for a reader regardless of the author’s learning progress', :aggregate_failures do
    learnt_at = Time.utc(2026, 11, 18, 10)
    cards = Array.new(23) do |index|
      learnt = index.odd?
      source.terms.create!(
        phrase: format('word %02d', index), meaning: "definition #{index}", learnt_at: learnt ? learnt_at : nil,
        success_count: learnt ? 3 : 1, last_reviewed_at: learnt_at + 1.day
      )
    end
    reader_session = signed_in_session(reader)

    cards.sort_by { |card| [card.priority, card.created_at, card.id] }.reverse.each_slice(20).with_index(1) do |page_cards, page|
      params = { page:, per_page: 100, limit: 100 }
      reader_session.get "#{source_path}/terms", params: params

      expect(reader_session.response).to have_http_status(:ok)
      result = json_response(reader_session.response)
      expected_cards = page_cards.map do |card|
        { id: card.id, phrase: card.phrase, meaning: card.meaning, priority: card.priority, source_id: source.id,
          observed_frequency: 1 }
      end
      expect(result).to eq(
        data: expected_cards,
        meta: { current_page: page, next_page: page < 2 ? page + 1 : nil, prev_page: page > 1 ? page - 1 : nil,
                total_pages: 2, total_count: 23, per_page: 20 }
      )

      %w[true false].each do |learnt_filter|
        reader_session.get "#{source_path}/terms", params: params.merge(learnt: learnt_filter)

        expect(reader_session.response).to have_http_status(:ok)
        expect(json_response(reader_session.response)).to eq(result)
      end
    end
  end

  it 'publishes a newly created source without a separate visibility step', :aggregate_failures do
    author_session = signed_in_session(author)
    reader_session = signed_in_session(reader)
    author_session.post '/api/v1/sources', params: { source: { title: 'Immediately visible' } }, as: :json
    expect(author_session.response).to have_http_status(:created)
    id = json_response(author_session.response).fetch(:id)

    reader_session.get '/api/v1/sources/public'
    expect(json_response(reader_session.response).fetch(:data)).to include(a_hash_including(id: id))
    reader_session.get "/api/v1/sources/#{id}"
    expect(reader_session.response).to have_http_status(:ok)
    reader_session.get "/api/v1/sources/#{id}/terms"
    expect(reader_session.response).to have_http_status(:ok)
  end

  it 'orders settings updates even when their timestamps are the same', :aggregate_failures do
    freeze_time do
      author_session = signed_in_session(author)

      author_session.patch source_path, params: { source: { title: 'First rename' } }, as: :json
      expect(author_session.response).to have_http_status(:accepted)
      first = json_response(author_session.response)
      expect(first).to include(title: 'First rename')

      author_session.patch source_path, params: { source: { title: 'Renamed dictionary' } }, as: :json
      expect(author_session.response).to have_http_status(:accepted)
      second = json_response(author_session.response)
      expect(second).to include(title: 'Renamed dictionary',
                               updated_at: first.fetch(:updated_at))

      author_session.get source_path
      expect(author_session.response).to have_http_status(:ok)
      expect(json_response(author_session.response)).to include(title: 'Renamed dictionary')
    end
  end

  it 'keeps direct access, editing, and practice restricted to the author' do
    term = source.terms.create!(phrase: 'Bank', meaning: 'банк', learnt_at: 1.day.ago)
    term_path = "/api/v1/terms/#{term.id}"
    reader_session = signed_in_session(reader)

    aggregate_failures do
      author_session = signed_in_session(author)
      author_session.get '/api/v1/terms', params: { source_id: source.id }
      expect(author_session.response).to have_http_status(:ok)
      expect(author_session.response.headers['Cache-Control']).to include('no-store')
      expect(json_response(author_session.response).fetch(:data).sole).to include(id: term.id, learnt: true)

      reader_session.get term_path
      expect(reader_session.response).to have_http_status(:not_found)

      reader_session.patch term_path, params: { term: { learnt: false } }, as: :json
      expect(reader_session.response).to have_http_status(:not_found)

      reader_session.delete term_path
      expect(reader_session.response).to have_http_status(:not_found)

      reader_session.post '/api/v1/terms', params: { term: { source_id: source.id, phrase: 'new card' } }, as: :json
      expect(reader_session.response).to have_http_status(:forbidden)

      reader_session.get '/api/v1/terms', params: { source_id: source.id }
      expect(json_response(reader_session.response)[:data]).to be_empty

      reader_session.get '/api/v1/terms/practice', params: { source_id: source.id }
      expect(reader_session.response).to have_http_status(:not_found)

      reader_session.post "#{source_path}/practice", as: :json
      expect(reader_session.response).to have_http_status(:not_found)

      reader_session.patch source_path, params: { source: { title: 'Changed' } }, as: :json
      expect(reader_session.response).to have_http_status(:not_found)

      reader_session.post '/api/v1/text_imports',
                          params: { source_id: source.id, frequencies: [{ key: 'new', occurrences: 1 }] }, as: :json
      expect(reader_session.response).to have_http_status(:not_found)

      reader_session.delete source_path
      expect(reader_session.response).to have_http_status(:not_found)
    end
  end

  it 'gives the reader an independent copy with their own initial learning status', :aggregate_failures do
    reader.update!(learning_threshold: 4)

    cloned_at = Time.current.change(usec: 0)
    original = source.terms.create!(phrase: 'Don’t', meaning: 'не роби', priority: 8)
    source.terms.create!(phrase: 'Bank', meaning: 'банк', priority: 3, learnt_at: cloned_at - 1.day)
    SourceProcessor.new(text: "DON’T don't hidden", source_id: source.id).call
    source.terms.find_by!(phrase: 'Hidden').destroy!
    known_source = reader.sources.create!(title: 'Existing dictionary')
    known_source.terms.create!(
      phrase: "don't", meaning: 'не роби', learnt_at: cloned_at - 4.days, success_count: 3,
      last_reviewed_at: cloned_at - 1.day
    )
    reader_session = travel_to(cloned_at) do
      signed_in_session(reader).tap { |browser| browser.post "#{source_path}/clone", as: :json }
    end

    expect(reader_session.response).to have_http_status(:created)
    copy = json_response(reader_session.response)
    copied_source_id = copy.fetch(:id)
    learnt_state = {
      learnt: true, success_count: 0,
      learnt_at: cloned_at.as_json, last_reviewed_at: nil
    }
    expect(copy).to include(user_id: reader.id)
    expect(copy[:terms]).to match([
      a_hash_including(phrase: "Don't", meaning: 'не роби', observed_frequency: 10, **learnt_state),
      a_hash_including(phrase: 'Bank', meaning: 'банк', observed_frequency: 3, learnt: false, success_count: 0,
                       learnt_at: nil, last_reviewed_at: nil)
    ])

    copied_id = copy[:terms].first.fetch(:id)
    reader_session.post '/api/v1/sessions/refresh', params: {}, as: :json
    expect(reader_session.response).to have_http_status(:no_content)
    reader_session.get "/api/v1/sources/#{copied_source_id}/terms", params: { learnt: true }
    expect(reader_session.response).to have_http_status(:ok)
    expect(json_response(reader_session.response).fetch(:data)).to match([
      a_hash_including(id: copied_id, source_id: copied_source_id, **learnt_state)
    ])
    expect(reader.terms.find(copied_id)).to have_attributes(last_reviewed_at: nil)

    reader_session.patch "/api/v1/terms/#{copied_id}", params: { term: { meaning: 'заборона' } }, as: :json
    expect(reader_session.response).to have_http_status(:accepted)
    expect(original.reload).to have_attributes(meaning: 'не роби', learnt: false)

    author_session = signed_in_session(author)
    import_counts(author_session, source.id, { "don't" => 1 })
    author_session.get "#{source_path}/terms"
    expect(json_response(author_session.response)[:data].find { |term| term[:id] == original.id })
      .to include(observed_frequency: 11)
    reader_session.get "/api/v1/terms/#{copied_id}"
    expect(json_response(reader_session.response)).to include(observed_frequency: 10)

    import_counts(reader_session, copied_source_id, { "don't" => 1 })
    reader_session.get "/api/v1/terms/#{copied_id}"
    expect(json_response(reader_session.response)).to include(id: copied_id, observed_frequency: 11)
    expect(original.reload.observed_frequency).to eq(11)

    reader_session.post '/api/v1/terms', params: { term: { phrase: 'Hidden', source_id: copied_source_id } }, as: :json
    expect(json_response(reader_session.response).first).to include(observed_frequency: 1)

    author_session.get "/api/v1/sources/#{copied_source_id}"
    expect(author_session.response).to have_http_status(:ok)
  end

  it "keeps the recipient's translation language when copying a source" do
    author.update!(translation_language: 'uk')
    reader.update!(translation_language: 'pl')
    reader_session = signed_in_session(reader)

    reader_session.post "#{source_path}/clone", as: :json

    expect(reader_session.response).to have_http_status(:created)
    expect(json_response(reader_session.response)).not_to have_key(:translation_language)
    expect(reader.reload.translation_language).to eq('pl')
  end

  def signed_in_session(user)
    open_session do |session|
      session.host! 'api.example.test'
      session.https!
      session.post '/api/v1/sessions', params: { session: { email: user.email, password: user.password } }, as: :json
    end
  end

  def import_counts(session, source_id, counts)
    frequencies = counts.map { |key, occurrences| { key:, occurrences: } }
    session.post '/api/v1/text_imports', params: { source_id:, frequencies: }, as: :json
    expect(session.response).to have_http_status(:ok)
  end
end
