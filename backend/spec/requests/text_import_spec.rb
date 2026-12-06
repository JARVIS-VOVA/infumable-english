# frozen_string_literal: true

RSpec.describe 'Text imports', type: :request do
  let(:user) { create(:user) }
  let(:source) { user.sources.create!(title: 'Dictionary') }
  let(:path) { '/api/v1/text_imports' }

  before { sign_in(user) }

  it 'imports only the submitted words and their priorities into an existing source', :aggregate_failures do
    post path, params: { source_id: source.id, frequencies: [{ key: 'king', occurrences: 3 }] }, as: :json

    expect(response).to have_http_status(:ok)
    expect(json_response).to include(id: source.id, terms_count: 1)
    expect(source.terms.sole).to have_attributes(phrase: 'King', priority: 3)
  end

  it 'rejects source creation through the import endpoint' do
    expect do
      post path, params: { source: { title: 'Imported' }, frequencies: [{ key: 'king', occurrences: 1 }] }, as: :json
    end.not_to change(Source, :count)
    expect(response).to have_http_status(:bad_request)
  end

  it 'adds repeated import counts without changing the card learning state', :aggregate_failures do
    card = source.terms.create!(phrase: 'King', meaning: 'monarch', priority: 2, success_count: 2)
    payload = { source_id: source.id, frequencies: [{ key: 'king', occurrences: 3 }] }

    2.times do
      post path, params: payload, as: :json
      expect(response).to have_http_status(:ok)
    end

    expect(source.terms.sole.id).to eq(card.id)
    expect(card.reload).to have_attributes(priority: 8, meaning: 'monarch', success_count: 2)
  end

  it 'rejects a projected unsafe count atomically', :aggregate_failures do
    card = source.terms.create!(phrase: 'King', priority: TextImportFrequencies::MAX_SAFE_INTEGER)
    payload = { source_id: source.id, frequencies: [{ key: 'jon', occurrences: 1 }, { key: 'king', occurrences: 2 }] }

    expect { post path, params: payload, as: :json }.not_to change { source.terms.pluck(:id, :priority) }
    expect(response).to have_http_status(:unprocessable_content)
    expect(source.terms.sole.id).to eq(card.id)
  end

  it 'rejects an unowned source' do
    other_source = create(:user).sources.create!(title: 'Private')
    post path, params: { source_id: other_source.id, frequencies: [{ key: 'king', occurrences: 1 }] }, as: :json

    expect(response).to have_http_status(:not_found)
    expect(other_source.terms).to be_empty
  end

  it 'rejects malformed JSON without importing any words', :aggregate_failures do
    expect do
      post path, params: '{', headers: { 'CONTENT_TYPE' => 'application/json', 'Origin' => 'http://www.example.com' }
    end.not_to change(Term, :count)

    expect(response).to have_http_status(:bad_request)
    expect(json_response).to eq(errors: ['Send a JSON import with word frequencies.'])
  end

  it 'rolls back words already imported when a card fails validation', :aggregate_failures do
    allow(SourceProcessor).to receive(:apply).and_wrap_original do |apply, destination, frequencies, keys|
      apply.call(destination, frequencies, keys)
      destination.terms.create!(phrase: nil, meaning: nil)
    end

    id = source.id
    expect do
      post path, params: { source_id: id, frequencies: [{ key: 'king', occurrences: 1 }] }, as: :json
    end.not_to change { source.terms.count }

    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response).to include(errors: ['Phrase or meaning must be present'])
  end

  [
    [],
    [nil],
    [{ key: 'King', occurrences: 1 }],
    [{ key: 'king', occurrences: 0 }],
    [{ key: 'king', occurrences: 1.25 }],
    [{ key: 'king', occurrences: TextImportFrequencies::MAX_SAFE_INTEGER + 1 }],
    [{ key: 'king', occurrences: 1 }, { key: 'king', occurrences: 1 }],
    [{ key: 'king😀', occurrences: 1 }]
  ].each do |frequencies|
    it "rejects invalid submitted counts #{frequencies.inspect}" do
      id = source.id
      expect do
        post path, params: { source_id: id, frequencies: frequencies }, as: :json
      end.not_to change(Term, :count)
      expect(response).to have_http_status(:bad_request)
    end
  end
end
