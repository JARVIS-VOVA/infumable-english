# frozen_string_literal: true

RSpec.describe 'Published dictionaries', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:author) { create(:user, password: 'password123') }
  let(:reader) { create(:user, password: 'password123') }
  let(:source) { Source.create!(user: author, title: 'Shared dictionary', is_public: true, target_language: 'uk') }
  let(:source_path) { "/api/v1/sources/#{source.id}" }

  it 'returns the same cards to both accounts with learning fields only for the author', :aggregate_failures do
    source.update!(push_enabled: true)
    learnt_at = Time.utc(2026, 11, 18, 10)
    learnt = source.terms.create!(phrase: 'bank', meaning: 'банк', priority: 7,
                                 learnt_at: learnt_at)
    unlearnt = source.terms.create!(phrase: 'bank', meaning: 'берег', priority: 7)
    SourceProcessor.new(text: 'bank BANK', source_id: source.id).call

    author_session = signed_in_session(author)
    author_session.get source_path

    expect(author_session.response).to have_http_status(:ok)
    expect(author_session.response.headers['Cache-Control']).to include('no-store')
    author_details = json_response(author_session.response)
    expect(author_details).to include(terms_count: 2, learnt_count: 1, unlearnt_count: 1, push_enabled: true)
    expect(author_details).not_to have_key(:terms)

    author_session.get "#{source_path}/terms"
    expect(author_session.response.headers['Cache-Control']).to include('no-store')
    expect(json_response(author_session.response)[:data]).to match([
      a_hash_including(id: learnt.id, learnt: true, learnt_at: learnt_at.as_json, content_version: 0, observed_frequency: 2),
      a_hash_including(id: unlearnt.id, learnt: false, learnt_at: nil, content_version: 0, observed_frequency: 2)
    ])

    reader_session = signed_in_session(reader)
    reader_session.get source_path
    response = reader_session.response

    expect(response).to have_http_status(:ok)
    expect(response.headers['Cache-Control']).to include('no-store')
    public_details = {
      id: source.id, title: source.title, is_public: true, user_id: author.id, target_language: 'uk',
      created_at: source.created_at.as_json, author_username: author.username, terms_count: 2
    }
    expect(json_response(response)).to eq(public_details)

    reader_session.get '/api/v1/sources/public'
    expect(reader_session.response).to have_http_status(:ok)
    expect(reader_session.response.headers['Cache-Control']).to include('no-store')
    expect(json_response(reader_session.response).fetch(:data)).to eq([public_details])

    reader_session.patch source_path, params: { source: { push_enabled: false } }, as: :json
    expect(reader_session.response).to have_http_status(:not_found)
    expect(source.reload).to be_push_enabled

    reader_session.get "#{source_path}/terms"
    expect(reader_session.response).to have_http_status(:ok)
    expect(reader_session.response.headers['Cache-Control']).to include('no-store')
    expect(json_response(reader_session.response)).to include(
      data: [
        { id: learnt.id, phrase: 'bank', meaning: 'банк', priority: 7, source_id: source.id, observed_frequency: 2 },
        { id: unlearnt.id, phrase: 'bank', meaning: 'берег', priority: 7, source_id: source.id, observed_frequency: 2 }
      ],
      meta: { current_page: 1, next_page: nil, prev_page: nil, total_pages: 1, total_count: 2, per_page: 10 }
    )
  end

  it 'keeps private changes and provider connections scoped to their accounts', :aggregate_failures do
    card = source.terms.create!(phrase: 'bank')
    snapshot = TranslationBatch.capture(source: source, term_ids: [card.id])
    TranslationBatch.new(source: source, snapshot: snapshot).call { { card.id => 'банк' } }
    card.reload.update!(learnt_at: 1.day.ago, learning_score: 3)
    author_session = signed_in_session(author)
    reader_session = signed_in_session(reader)
    reader_session.get source_path
    expect(reader_session.response).to have_http_status(:ok)
    before_changes = json_response(reader_session.response)

    author.translation_provider_keys.create!(provider: 'groq', api_key: 'fake-author-key-for-testing')
    reader.translation_provider_keys.create!(provider: 'openrouter', api_key: 'fake-reader-key-for-testing')
    author_session.patch source_path, params: { source: { push_enabled: true } }, as: :json
    expect(author_session.response).to have_http_status(:accepted)
    expect(json_response(author_session.response)).to include(push_enabled: true, settings_revision: 1)

    reader_session.get source_path
    expect(reader_session.response).to have_http_status(:ok)
    expect(json_response(reader_session.response)).to eq(before_changes)

    reader_session.get '/api/v1/sources/public'
    expect(json_response(reader_session.response).fetch(:data)).to eq([before_changes])

    reader_session.get "#{source_path}/terms", params: { learnt: false }
    expect(reader_session.response).to have_http_status(:ok)
    expect(json_response(reader_session.response).fetch(:data)).to eq([
      { id: card.id, phrase: 'bank', meaning: 'банк', priority: card.priority, source_id: source.id, observed_frequency: nil }
    ])

    author_session.get "/api/v1/terms/#{card.id}"
    expect(json_response(author_session.response)).to include(meaning: 'банк', automatic_translation: true)

    reader_session.post "#{source_path}/clone", as: :json
    expect(reader_session.response).to have_http_status(:created)
    copy = json_response(reader_session.response)
    expect(copy.keys).to match_array(before_changes.keys + %i[push_enabled settings_revision updated_at terms])
    expect(copy).to include(user_id: reader.id, is_public: false, push_enabled: false, settings_revision: 0)
    expect(copy.fetch(:terms).sole).to include(phrase: 'bank', meaning: 'банк', automatic_translation: true,
                                              learnt: false, learning_score: 0)

    provider_path = '/api/v1/translation_provider_keys'
    reader_session.get provider_path, params: { expected_user_id: author.id }
    expect(reader_session.response).to have_http_status(:conflict)

    reader_session.get provider_path, params: { expected_user_id: reader.id }
    expect(reader_session.response).to have_http_status(:ok)
    expect(json_response(reader_session.response)).to contain_exactly(
      { provider: 'groq', connected: false }, { provider: 'openrouter', connected: true }
    )

    author_session.get provider_path, params: { expected_user_id: author.id }
    expect(author_session.response).to have_http_status(:ok)
    expect(json_response(author_session.response)).to contain_exactly(
      { provider: 'groq', connected: true }, { provider: 'openrouter', connected: false }
    )
  end

  it 'paginates all published cards for a reader regardless of the author’s learning progress', :aggregate_failures do
    learnt_at = Time.utc(2026, 11, 18, 10)
    cards = Array.new(23) do |index|
      learnt = index.odd?
      source.terms.create!(
        phrase: format('word %02d', index), meaning: "definition #{index}", learnt_at: learnt ? learnt_at : nil,
        learning_score: learnt ? 3 : 1, next_review_at: learnt_at + 1.day
      )
    end
    reader_session = signed_in_session(reader)

    cards.each_slice(10).with_index(1) do |page_cards, page|
      params = { page:, per_page: 100, limit: 100 }
      reader_session.get "#{source_path}/terms", params: params

      expect(reader_session.response).to have_http_status(:ok)
      result = json_response(reader_session.response)
      expected_cards = page_cards.map do |card|
        { id: card.id, phrase: card.phrase, meaning: card.meaning, priority: card.priority, source_id: source.id,
          observed_frequency: nil }
      end
      expect(result).to eq(
        data: expected_cards,
        meta: { current_page: page, next_page: page < 3 ? page + 1 : nil, prev_page: page > 1 ? page - 1 : nil,
                total_pages: 3, total_count: 23, per_page: 10 }
      )

      %w[true false].each do |learnt_filter|
        reader_session.get "#{source_path}/terms", params: params.merge(learnt: learnt_filter)

        expect(reader_session.response).to have_http_status(:ok)
        expect(json_response(reader_session.response)).to eq(result)
      end
    end
  end

  it 'allows the author to view a private dictionary and denies the reader access and copies', :aggregate_failures do
    path = source_path
    author_session = signed_in_session(author)
    reader_session = signed_in_session(reader)
    reader_session.get '/api/v1/sources/public'
    expect(json_response(reader_session.response).fetch(:data).sole).to include(id: source.id)

    author_session.patch path, params: { source: { is_public: false, push_enabled: true } }, as: :json
    expect(author_session.response).to have_http_status(:accepted)
    author_session.get path
    expect(author_session.response).to have_http_status(:ok)
    author_session.get "#{path}/terms"
    expect(author_session.response).to have_http_status(:ok)
    author_session.post "#{path}/clone", as: :json
    expect(author_session.response).to have_http_status(:created)
    expect(json_response(author_session.response)).to include(user_id: author.id, is_public: false, push_enabled: false)

    reader_session.get '/api/v1/sources/public'
    expect(json_response(reader_session.response).fetch(:data)).to be_empty
    reader_session.get path
    expect(reader_session.response).to have_http_status(:forbidden)
    reader_session.get "#{path}/terms"
    expect(reader_session.response).to have_http_status(:forbidden)

    reader_session.post "#{path}/clone", as: :json
    expect(reader_session.response).to have_http_status(:forbidden)

    author_session.patch path, params: { source: { is_public: true } }, as: :json
    expect(author_session.response).to have_http_status(:accepted)
    reader_session.get '/api/v1/sources/public'
    expect(json_response(reader_session.response).fetch(:data).sole).to include(id: source.id)
  end

  it 'orders settings updates even when their timestamps are the same', :aggregate_failures do
    freeze_time do
      author_session = signed_in_session(author)

      author_session.patch source_path, params: { source: { target_language: 'pl' } }, as: :json
      expect(author_session.response).to have_http_status(:accepted)
      first = json_response(author_session.response)
      expect(first).to include(settings_revision: 1, target_language: 'pl', is_public: true)

      author_session.patch source_path, params: { source: { title: 'Private dictionary', is_public: false } }, as: :json
      expect(author_session.response).to have_http_status(:accepted)
      second = json_response(author_session.response)
      expect(second).to include(settings_revision: 2, title: 'Private dictionary', is_public: false,
                               updated_at: first.fetch(:updated_at))

      author_session.get source_path
      expect(author_session.response).to have_http_status(:ok)
      expect(json_response(author_session.response)).to include(settings_revision: 2, is_public: false)
    end
  end

  { details: '', terms: '/terms', copy: '/clone' }.each do |operation, suffix|
    it "denies #{operation} when access is withdrawn after the first source read" do
      author_session = signed_in_session(author)
      reader_session = signed_in_session(reader)
      path = source_path

      make_private_after_first_source_read(author_session, path) do
        if operation == :copy
          reader_session.post "#{path}#{suffix}", as: :json
        else
          reader_session.get "#{path}#{suffix}"
        end
      end

      expect(reader_session.response).to have_http_status(:forbidden)
      expect(reader_session.response.body).to be_empty
      expect(reader.sources).to be_empty
    end
  end

  it 'keeps direct access, editing, and practice restricted to the author' do
    term = source.terms.create!(phrase: 'bank', meaning: 'банк', learnt_at: 1.day.ago)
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

  it 'gives the reader an independent private copy with their own initial learning status', :aggregate_failures do
    allow(ENV).to receive(:fetch).and_call_original
    allow(ENV).to receive(:fetch).with('RECALL_SCORE_THRESHOLD').and_return('4')

    cloned_at = Time.utc(2026, 11, 18, 10)
    original = source.terms.create!(phrase: 'Don’t', meaning: 'не роби', priority: 8)
    source.terms.create!(phrase: 'bank', meaning: 'банк', priority: 3, learnt_at: cloned_at - 1.day)
    SourceProcessor.new(text: "DON’T don't hidden", source_id: source.id).call
    source.terms.find_by!(phrase: 'Hidden').destroy!
    known_source = reader.sources.create!(title: 'Existing dictionary')
    known_source.terms.create!(
      phrase: "don't", meaning: 'не роби', learnt_at: cloned_at - 4.days, learning_score: 3, learning_threshold: 3,
      rules_version: 1, success_count: 6, spacing_step: 2, next_review_at: cloned_at + 6.days,
      last_reviewed_at: cloned_at - 1.day, last_notified_at: cloned_at - 2.days
    )
    reader_session = signed_in_session(reader)

    travel_to(cloned_at) { reader_session.post "#{source_path}/clone", as: :json }

    expect(reader_session.response).to have_http_status(:created)
    copy = json_response(reader_session.response)
    copied_source_id = copy.fetch(:id)
    learnt_state = {
      learnt: true, learning_score: 4, learning_threshold: 4, success_count: 0,
      learnt_at: cloned_at.as_json, next_review_at: (cloned_at + 1.day).as_json, next_review_kind: 'long'
    }
    expect(copy).to include(user_id: reader.id, is_public: false, target_language: 'uk')
    expect(copy[:terms]).to match([
      a_hash_including(phrase: 'Don’t', meaning: 'не роби', observed_frequency: 2, **learnt_state),
      a_hash_including(phrase: 'bank', meaning: 'банк', observed_frequency: nil, learnt: false, learning_score: 0,
                       learnt_at: nil, next_review_at: nil)
    ])

    copied_id = copy[:terms].first.fetch(:id)
    reader_session.get "/api/v1/sources/#{copied_source_id}/terms", params: { learnt: true }
    expect(reader_session.response).to have_http_status(:ok)
    expect(json_response(reader_session.response).fetch(:data)).to match([
      a_hash_including(id: copied_id, source_id: copied_source_id, **learnt_state)
    ])
    expect(reader.terms.find(copied_id)).to have_attributes(learning_threshold: 4, spacing_step: 0,
                                                          last_reviewed_at: nil, last_notified_at: nil)

    reader_session.patch "/api/v1/terms/#{copied_id}", params: { term: { meaning: 'заборона' } }, as: :json
    expect(reader_session.response).to have_http_status(:accepted)
    expect(original.reload).to have_attributes(meaning: 'не роби', learnt: false)

    author_session = signed_in_session(author)
    import_counts(author_session, source.id, { "don't" => 1 })
    author_session.get "#{source_path}/terms"
    expect(json_response(author_session.response)[:data].find { |term| term[:id] == original.id })
      .to include(observed_frequency: 3)
    reader_session.get "/api/v1/terms/#{copied_id}"
    expect(json_response(reader_session.response)).to include(observed_frequency: 2)

    import_counts(reader_session, copied_source_id, { "don't" => 1 })
    reader_session.get "/api/v1/terms/#{copied_id}"
    expect(json_response(reader_session.response)).to include(id: copied_id, observed_frequency: 3)
    expect(original.reload.observed_frequency).to eq(3)

    reader_session.post '/api/v1/terms', params: { term: { phrase: 'Hidden', source_id: copied_source_id } }, as: :json
    expect(json_response(reader_session.response).first).to include(observed_frequency: nil)

    author_session.get "/api/v1/sources/#{copied_source_id}"
    expect(author_session.response).to have_http_status(:forbidden)
  end

  %w[pt-BR ca-ES-valencia].each do |language|
    it "copies the stored language #{language} exactly" do
      Source.where(id: source.id).update_all(['target_language = ?', language])
      reader_session = signed_in_session(reader)

      reader_session.post "#{source_path}/clone", as: :json

      expect(reader_session.response).to have_http_status(:created)
      copy = json_response(reader_session.response)
      expect(copy).to include(user_id: reader.id, is_public: false, target_language: language, settings_revision: 0)
      expect(reader.sources.find(copy.fetch(:id)).target_language).to eq(language)
    end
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
    path = "/api/v1/text_imports/#{json_response(session.response).fetch(:id)}/confirm"
    session.post path, params: { selected_keys: counts.keys }, as: :json
    expect(session.response).to have_http_status(:ok)
  end

  def make_private_after_first_source_read(author_session, path)
    withdrawn = false
    subscriber = lambda do |*_args, payload|
      next if withdrawn || !payload[:sql].start_with?('SELECT "sources".* FROM "sources" WHERE "sources"."id" =')

      withdrawn = true
      author_session.patch path, params: { source: { is_public: false } }, as: :json
      expect(author_session.response).to have_http_status(:accepted)
      import_counts(author_session, source.id, { 'confidential' => 2 })
      author_session.get "#{path}/terms"
      expect(json_response(author_session.response)[:data]).to match([
        a_hash_including(phrase: 'Confidential', observed_frequency: 2)
      ])
    end

    ActiveSupport::Notifications.subscribed(subscriber, 'sql.active_record') { yield }
    expect(withdrawn).to be(true)
  end
end
