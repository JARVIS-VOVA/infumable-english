# frozen_string_literal: true

RSpec.describe 'Practice terms', type: :request do
  let(:user) { create(:user, password: 'password123') }
  let(:source) { Source.create!(user: user, title: 'My source') }

  before do
    host! 'api.example.test'
    https!
    post '/api/v1/sessions', params: { session: { email: user.email, password: 'password123' } }, as: :json
  end

  it 'returns only unlearnt terms from the selected source' do
    other_source = Source.create!(user: user, title: 'Another source')
    term = source.terms.create!(phrase: 'Eligible')
    source.terms.create!(phrase: 'Learnt', learnt_at: 1.day.ago)
    other_source.terms.create!(phrase: 'From another source')

    get '/api/v1/terms/practice', params: { source_id: source.id }

    expect(response).to have_http_status(:ok)
    expect(json_response[:data].pluck(:id)).to eq([term.id])
    expect(json_response.dig(:meta, :next_cursor)).to be_nil
  end

  it 'denies practice on a public source owned by another account' do
    other_source = Source.create!(user: create(:user), title: 'Another account', is_public: true)

    get '/api/v1/terms/practice', params: { source_id: other_source.id }

    expect(response).to have_http_status(:not_found)
  end

  it 'rejects a malformed cursor' do
    get '/api/v1/terms/practice', params: { source_id: source.id, cursor: 'invalid' }

    expect(response).to have_http_status(:bad_request)
  end

  it 'continues in the same order after learnt terms and the boundary term are removed' do
    timestamp = Time.utc(2026, 1, 1)
    terms = Array.new(25) do |index|
      source.terms.create!(
        phrase: "Card #{index}",
        priority: index % 3 + 1, created_at: timestamp + Rational(index / 6, 100_000)
      )
    end
    ordered = terms.sort_by { |term| [term.priority, term.created_at, term.id] }.reverse
    first_batch, final_batch = ordered.take(20), ordered.drop(20)

    get '/api/v1/terms/practice', params: { source_id: source.id }
    cursor = json_response.dig(:meta, :next_cursor)
    expect(json_response[:data].pluck(:id)).to eq(first_batch.map(&:id))

    first_batch.first.update!(learnt_at: 1.day.ago)
    first_batch.last.destroy!
    get '/api/v1/terms/practice', params: { source_id: source.id, cursor: cursor }

    expect(json_response[:data].pluck(:id)).to eq(final_batch.map(&:id))
    expect(json_response.dig(:meta, :next_cursor)).to be_nil
  end

  it 'ranks confirmed occurrences first and paginates into the legacy order' do
    banks = Array.new(20) do |index|
      source.terms.create!(phrase: 'bank', meaning: "Meaning #{index}")
    end
    legacy = source.terms.create!(phrase: 'Unknown', priority: 99)
    SourceProcessor.new(text: 'bank BANK rare', source_id: source.id).call

    get '/api/v1/terms/practice', params: { source_id: source.id }
    expect(json_response[:data].pluck(:id)).to eq(banks.reverse.map(&:id))

    cursor = json_response.dig(:meta, :next_cursor)
    get '/api/v1/terms/practice', params: { source_id: source.id, cursor: cursor }
    expect(json_response[:data]).to match([
      a_hash_including(phrase: 'Rare', observed_frequency: 1),
      a_hash_including(id: legacy.id, observed_frequency: nil)
    ])
    expect(json_response.dig(:meta, :next_cursor)).to be_nil
  end

  it 'drops the old form fallback priority only after a successful rename', :aggregate_failures do
    legacy = source.terms.create!(phrase: "Don't", meaning: 'warning', priority: 99)
    sibling = source.terms.create!(phrase: 'Stop', meaning: 'warning', priority: 2)
    path = "/api/v1/terms/#{legacy.id}"

    patch path, params: { term: { phrase: 'don’t' }, expected_content_version: 0 }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(priority: 99, content_version: 0)

    expect do
      patch path, params: { term: { phrase: 'STOP' }, expected_content_version: 0 }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end.not_to change { legacy.reload.attributes }

    patch path, params: { term: { phrase: 'Wait' }, expected_content_version: 0 }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(priority: 1, content_version: 1)

    get '/api/v1/terms/practice', params: { source_id: source.id }
    expect(json_response[:data]).to match([
      a_hash_including(id: sibling.id, observed_frequency: nil),
      a_hash_including(id: legacy.id, observed_frequency: nil)
    ])
  end
end
