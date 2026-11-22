# frozen_string_literal: true

RSpec.describe 'Vocabulary data integrity', type: :request do
  let(:user) { create(:user) }
  let(:source) { Source.create!(user: user, title: 'My words') }
  let(:scheduled_progress) do
    reviewed_at = 1.day.ago.change(usec: 0)
    {
      learning_score: 3, success_count: 5, learnt_at: reviewed_at, learning_threshold: 3, rules_version: 1,
      spacing_step: 1, next_review_at: reviewed_at + 3.days, last_reviewed_at: reviewed_at, last_notified_at: reviewed_at
    }
  end
  let(:cleared_progress) do
    {
      learning_score: 0, success_count: 0, learnt: false, learnt_at: nil, learning_threshold: nil, rules_version: nil,
      spacing_step: nil, next_review_at: nil, last_reviewed_at: nil, last_notified_at: nil, next_review_kind: nil
    }
  end

  before do
    host! 'api.example.test'
    https!
    post '/api/v1/sessions', params: { session: { email: user.email, password: user.password } }, as: :json
  end

  it 'keeps source pagination totals accurate beyond the first page' do
    5.times { |n| source.terms.create!(phrase: "word #{n}") }

    get '/api/v1/terms', params: { source_id: source.id, per_page: 2, page: 2 }

    expect(json_response[:data].size).to eq(2)
    expect(json_response[:meta]).to include(total_count: 5, total_pages: 3, current_page: 2)
  end

  it 'does not return another accounts private terms through user_id' do
    other = create(:user)
    private_source = Source.create!(user: other, title: 'Private')
    private_source.terms.create!(phrase: 'private word')

    get '/api/v1/terms', params: { user_id: other.id, source_id: private_source.id }

    expect(response).to have_http_status(:ok)
    expect(json_response[:data]).to be_empty
  end

  it 'rejects moving a card between languages without changing either dictionary', :aggregate_failures do
    source.update!(target_language: 'uk')
    other_source = user.sources.create!(title: 'Polish words', target_language: 'pl')
    term = source.terms.create!(phrase: 'bank', meaning: 'банк', priority: 9, **scheduled_progress)
    other_term = other_source.terms.create!(phrase: 'bank', meaning: 'brzeg')
    records = [source, other_source, term, other_term]

    expect do
      patch "/api/v1/terms/#{term.id}", params: {
        term: { source_id: other_source.id, phrase: 'river bank', meaning: 'brzeg rzeki' },
        expected_content_version: term.content_version
      }, as: :json
    end.not_to change { records.map { |record| record.reload.attributes } }

    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response[:errors]).to include('Source cannot be changed after creation')
  end

  it 'edits matching phrases in place for current and legacy clients', :aggregate_failures do
    source.update!(target_language: 'uk')
    other_source = user.sources.create!(title: 'Polish words', target_language: 'pl')
    term = source.terms.create!(phrase: 'bank', meaning: 'берег')
    other_term = other_source.terms.create!(phrase: 'bank', meaning: 'brzeg')
    dictionaries = [source, other_source]

    expect do
      patch "/api/v1/terms/#{term.id}", params: {
        term: { phrase: 'river bank', meaning: 'берег річки' }, expected_content_version: term.content_version
      }, as: :json
    end.not_to change { [*dictionaries, other_term].map { |record| record.reload.attributes } }

    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(
      id: term.id, source_id: source.id, phrase: 'river bank', meaning: 'берег річки'
    )
    expect(term.reload).to have_attributes(source_id: source.id, phrase: 'river bank', meaning: 'берег річки')

    expect do
      patch "/api/v1/terms/#{other_term.id}", params: {
        term: { source_id: other_source.id.to_s, phrase: 'river bank', meaning: 'brzeg rzeki' }
      }, as: :json
    end.not_to change { [*dictionaries, term].map { |record| record.reload.attributes } }

    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(
      id: other_term.id, source_id: other_source.id, phrase: 'river bank', meaning: 'brzeg rzeki'
    )
    expect(other_term.reload).to have_attributes(
      source_id: other_source.id, phrase: 'river bank', meaning: 'brzeg rzeki'
    )
  end

  it 'rejects a duplicate normalized phrase and definition without changing either card' do
    existing = source.terms.create!(phrase: 'DON’T', meaning: "cafe\u0301", priority: 4, **scheduled_progress)
    term = source.terms.create!(phrase: "Don't", priority: 2, **scheduled_progress)
    original_cards = [existing.reload.attributes, term.reload.attributes]

    patch "/api/v1/terms/#{term.id}", params: { term: { meaning: '  café  ' }, expected_content_version: 0 }, as: :json

    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response[:errors]).to include('A card with this phrase and definition already exists in this source')
    expect([existing.reload.attributes, term.reload.attributes]).to eq(original_cards)
  end

  it 'resets only the newly translated card and returns it to practice', :aggregate_failures do
    same_source_card = source.terms.create!(phrase: 'DON’T', meaning: 'не роби', **scheduled_progress)
    other_source = user.sources.create!(title: 'Other words')
    other_source_card = other_source.terms.create!(phrase: 'DON’T', meaning: 'не треба', **scheduled_progress)
    term = source.terms.create!(phrase: "Don't", priority: 3, **scheduled_progress)
    untouched_records = [source, same_source_card, other_source, other_source_card]

    expect do
      patch "/api/v1/terms/#{term.id}", params: { term: { meaning: 'не треба' } }, as: :json
    end.not_to change { untouched_records.map { |record| record.reload.attributes } }

    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(
      id: term.id, meaning: 'не треба', priority: 3, learning_score: 0, success_count: 0, learnt: false,
      learnt_at: nil, next_review_at: nil, next_review_kind: nil
    )
    expect(term.reload).to have_attributes(phrase: "Don't", meaning: 'не треба', **cleared_progress)

    get '/api/v1/terms/practice', params: { source_id: source.id }
    expect(json_response[:data]).to contain_exactly(a_hash_including(id: term.id, meaning: 'не треба', learnt: false))
  end

  it 'keeps progress and version when saving canonically identical content on a legacy duplicate' do
    source.terms.create!(phrase: 'DON’T', meaning: 'café')
    term = source.terms.create!(phrase: "Don't", meaning: "cafe\u0301", **scheduled_progress)

    patch "/api/v1/terms/#{term.id}", params: {
      term: { phrase: '  donʼt  ', meaning: '  café  ' }, expected_content_version: 0
    }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(term.reload).to have_attributes(
      phrase: 'donʼt', meaning: 'café', learnt: true, content_version: 0, next_review_kind: 'long', **scheduled_progress
    )
  end

  it 'clears progress for a changed word form while preserving the match in another source' do
    term = source.terms.create!(phrase: 'work', meaning: 'праця', **scheduled_progress)
    other_source = user.sources.create!(title: 'Other words')
    match = other_source.terms.create!(phrase: 'WORK', meaning: 'праця', **scheduled_progress)

    expect do
      patch "/api/v1/terms/#{term.id}", params: { term: { phrase: 'Worked' } }, as: :json
    end.not_to change { match.reload.attributes }

    expect(response).to have_http_status(:accepted)
    expect(term.reload).to have_attributes(
      phrase: 'Worked', meaning: 'праця', content_version: 1, **cleared_progress
    )
  end

  it 'rejects stale content and progress writes after edits restore the original definition', :aggregate_failures do
    term = source.terms.create!(phrase: 'Bank', meaning: 'shore', learnt_at: 1.day.ago)
    path = "/api/v1/terms/#{term.id}"
    review_path = "/api/v1/sources/#{source.id}/terms/#{term.id}/recall"
    snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'web')
    get path
    version = json_response.fetch(:content_version)

    patch path, params: { term: { meaning: 'Shore' }, expected_content_version: version }, as: :json
    expect(json_response).to include(content_version: version + 1, learnt: false, learnt_at: nil)
    patch path, params: { term: { meaning: 'shore' }, expected_content_version: version + 1 }, as: :json
    expect(json_response).to include(content_version: version + 2)

    patch path, params: { term: { meaning: 'draft' }, expected_content_version: version }, as: :json
    expect(response).to have_http_status(:conflict)
    expect(json_response[:errors]).to include('This card changed. Reload it to continue.')
    post review_path, params: { answer: 'remember', snapshot: snapshot }, as: :json
    expect(response).to have_http_status(:conflict)
    expect(term.reload).to have_attributes(meaning: 'shore', learnt: false, content_version: version + 2)

    get '/api/v1/terms/practice', params: { source_id: source.id }
    expect(json_response[:data]).to contain_exactly(a_hash_including(id: term.id, content_version: version + 2))
  end

  it 'locks the account without blocking foreign-key checks before locking the source and card' do
    term = source.terms.create!(phrase: 'Bank')
    writes = []
    subscriber = lambda do |*_args, payload|
      sql = payload[:sql]
      writes << sql if sql.match?(/FOR (?:NO KEY )?UPDATE/) || sql.start_with?('UPDATE "terms"')
    end

    ActiveSupport::Notifications.subscribed(subscriber, 'sql.active_record') do
      patch "/api/v1/terms/#{term.id}", params: { term: { meaning: 'shore' }, expected_content_version: 0 }, as: :json
    end

    expect(response).to have_http_status(:accepted)
    expect(writes).to match([/FROM "users".*FOR NO KEY UPDATE/, /FROM "sources".*FOR UPDATE/,
                             /FROM "terms".*FOR UPDATE/, /UPDATE "terms"/])
  end

  it 'rejects a stale practice definition after the same card was translated elsewhere' do
    term = source.terms.create!(phrase: 'Bank', priority: 3)
    patch "/api/v1/terms/#{term.id}", params: { term: { meaning: 'financial institution' } }, as: :json

    patch "/api/v1/terms/#{term.id}", params: {
      term: { meaning: 'shore' }, expected_content: { phrase: 'Bank', meaning: nil }
    }, as: :json

    expect(response).to have_http_status(:conflict)
    expect(term.reload).to have_attributes(phrase: 'Bank', meaning: 'financial institution', learnt: false, priority: 3)
  end

  it 'requires an explicit review for progress even on canonically equivalent content' do
    term = source.terms.create!(phrase: "Cafe\u0301", meaning: 'coffee shop')

    patch "/api/v1/terms/#{term.id}", params: {
      term: { learnt: true }, expected_content: { phrase: 'CAFÉ', meaning: 'coffee shop' }
    }, as: :json

    expect(response).to have_http_status(:unprocessable_content)
    expect(term.reload).not_to be_learnt
  end

  it 'returns source counts without loading every term into memory' do
    source.terms.create!(phrase: 'hello')
    selects = []
    subscriber = ->(_name, _start, _finish, _id, payload) { selects << payload[:sql] }

    ActiveSupport::Notifications.subscribed(subscriber, 'sql.active_record') { get '/api/v1/sources' }

    expect(json_response[:data].first[:terms_count]).to eq(1)
    expect(selects.grep(/SELECT "terms"\.\*/)).to be_empty
  end

  it 'does not expose emails or notification schedules through public profiles' do
    get "/api/v1/users/#{user.id}"

    expect(json_response).to eq(id: user.id, username: user.username)
  end

  it 'rejects a null notification setting instead of raising a database exception' do
    patch '/api/v1/current_user', params: { user: { notifications_enabled: nil } }, as: :json
    expect(response).to have_http_status(:unprocessable_content)
  end

  it 'rejects a null source visibility instead of raising a database exception' do
    patch "/api/v1/sources/#{source.id}", params: { source: { is_public: nil } }, as: :json
    expect(response).to have_http_status(:unprocessable_content)
  end
end
