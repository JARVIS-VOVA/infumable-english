# frozen_string_literal: true

RSpec.describe 'Excel term import', type: :request do
  let(:user) { create(:user, password: 'password123') }
  let(:source) { user.sources.create!(title: 'My dictionary') }

  before do
    host! 'api.example.test'
    https!
    post '/api/v1/sessions', params: { session: { email: user.email, password: user.password } }, as: :json
  end

  it 'reports physical rows with missing words and rejects the entire batch' do
    import([
      { source_id: source.id, phrase: 'Valid', row_number: 4 },
      {},
      { source_id: source.id, phrase: '  ', meaning: 'Missing word', row_number: 9 },
      { source_id: source.id, meaning: 'Another missing word' }
    ])

    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response[:errors]).to eq(['Add a word or phrase in column A on Excel rows 4, 9.'])
    expect(source.terms).to be_empty
  end

  it 'removes NUL characters before normalizing text and skips a row containing only NULs' do
    import([
      { phrase: "\0", meaning: "\0\0" },
      { source_id: source.id, phrase: "  ex\0ample ", meaning: " de\0fi\0nition  " }
    ])

    expect(response).to have_http_status(:created)
    expect(json_response).to match([a_hash_including(phrase: 'Example', meaning: 'definition')])
    expect(source.terms.pluck(:phrase, :meaning)).to eq([['Example', 'definition']])
  end

  it 'reports a NUL-only phrase with a translation by Excel row and creates no cards' do
    import([
      { source_id: source.id, phrase: 'Valid', row_number: 4 },
      { phrase: "\0", meaning: "\0", row_number: 7 },
      { source_id: source.id, phrase: "\0", meaning: " Trans\0lation ", row_number: 12 }
    ])

    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response[:errors]).to eq(['Add a word or phrase in column A on Excel row 12.'])
    expect(source.terms).to be_empty
  end

  [42, nil].each do |invalid_row|
    it "rejects the entire batch when a row is #{invalid_row.inspect}" do
      import([{ source_id: source.id, phrase: 'Valid' }, invalid_row])

      expect(response).to have_http_status(:unprocessable_content)
      expect(json_response[:errors]).to eq(['Batch row 2 must be an object.'])
      expect(source.terms).to be_empty
    end
  end

  { object: { text: 'Meaning' }, array: ['Meaning'] }.each do |kind, invalid_meaning|
    it "rejects the entire batch when a translation is an #{kind}" do
      import([
        { source_id: source.id, phrase: 'Valid' },
        { source_id: source.id, phrase: 'Another word', meaning: invalid_meaning, row_number: 7 }
      ])

      expect(response).to have_http_status(:unprocessable_content)
      expect(json_response[:errors]).to eq(['The meaning on Excel row 7 must be a string or null.'])
      expect(source.terms).to be_empty
    end
  end

  it 'rejects an object in place of the batch array' do
    import({ source_id: source.id, phrase: 'Word' })

    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response[:errors]).to eq(['Terms must be an array of row objects.'])
    expect(source.terms).to be_empty
  end

  it 'rejects an invalid row number instead of replacing it with the row position' do
    import([{ source_id: source.id, phrase: 'Word', row_number: 1.5 }])

    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response[:errors]).to eq(['The row_number on batch row 1 must be a positive integer.'])
    expect(source.terms).to be_empty
  end

  it 'rejects a non-integer source ID on a populated row' do
    import([
      { source_id: source.id, phrase: 'Valid' },
      { source_id: "#{source.id}junk", phrase: 'Invalid', row_number: 9 }
    ])

    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response[:errors]).to eq(['The source_id on Excel row 9 must be a positive integer.'])
    expect(source.terms).to be_empty
  end

  it 'requires a source ID only for rows with content' do
    import([{}, { phrase: 'Word' }])

    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response[:errors]).to eq(['The source_id on Excel row 2 must be a positive integer.'])
    expect(source.terms).to be_empty
  end

  it 'accepts decimal IDs and row numbers as form-encoded values' do
    post '/api/v1/terms', params: { terms: [{ source_id: source.id.to_s, phrase: 'Word', row_number: '08' }] },
                          headers: { 'Origin' => 'https://api.example.test' }

    expect(response).to have_http_status(:created)
    expect(json_response.first).to include(phrase: 'Word', source_id: source.id)
  end

  it 'rejects the entire batch if any word targets a source owned by another account' do
    foreign_source = create(:user).sources.create!(title: 'Private dictionary')
    import([
      { source_id: source.id, phrase: 'First word' },
      { source_id: foreign_source.id, phrase: 'Second word' }
    ])

    expect(response).to have_http_status(:forbidden)
    expect(source.terms).to be_empty
    expect(foreign_source.terms).to be_empty
  end

  it 'skips only exact normalized pairs in each source and preserves prior learning state', :aggregate_failures do
    reviewed_at = 1.day.ago.change(usec: 0)
    learnt = source.terms.create!(
      phrase: 'DOn’T', meaning: "cafe\u0301", success_count: 5,
      learnt_at: reviewed_at, last_reviewed_at: reviewed_at)
    unlearnt = source.terms.create!(
      phrase: "Don't", meaning: 'arrête', success_count: 4,
      learnt_at: nil, last_reviewed_at: Time.current
    )
    existing_cards = [learnt, unlearnt]
    original_attributes = existing_cards.map { |card| card.reload.attributes }
    other_source = user.sources.create!(title: 'Another dictionary')
    rows = [
      { source_id: source.id, phrase: "  DON'T  ", meaning: ' café ' },
      { source_id: source.id, phrase: 'don’t', meaning: " arre\u0302te " },
      { source_id: source.id, phrase: "Don't", meaning: 'Café' },
      { source_id: source.id, phrase: 'Leave' },
      { source_id: source.id, phrase: 'LEAVE', meaning: '   ' },
      { source_id: other_source.id, phrase: "Don't", meaning: 'café' },
      {}
    ]

    get "/api/v1/sources/#{source.id}"
    expect(json_response).to include(terms_count: 2, learnt_count: 1, unlearnt_count: 1, learning_count: 1, new_count: 0)

    import(rows)

    expect(response).to have_http_status(:created)
    expect(json_response).to match([
      a_hash_including(phrase: "Don't", meaning: 'Café', source_id: source.id, observed_frequency: 1),
      a_hash_including(phrase: 'Leave', meaning: nil, source_id: source.id, observed_frequency: 1),
      a_hash_including(phrase: "Don't", meaning: 'café', source_id: other_source.id, observed_frequency: 1)
    ])
    variant_id, blank_id, other_id = json_response.pluck(:id)
    expect(existing_cards.map { |card| card.reload.attributes }).to eq(original_attributes)

    get "/api/v1/sources/#{source.id}"
    expect(json_response).to include(terms_count: 4, learnt_count: 1, unlearnt_count: 3, learning_count: 1, new_count: 2)

    import(rows)

    expect(response).to have_http_status(:created)
    expect(json_response).to eq([])
    expect(source.terms.pluck(:id)).to contain_exactly(learnt.id, unlearnt.id, variant_id, blank_id)
    expect(other_source.terms.pluck(:id)).to eq([other_id])
    expect(existing_cards.map { |card| card.reload.attributes }).to eq(original_attributes)
  end

  it 'checks exact translations before filling the oldest blank card and keeps source observations', :aggregate_failures do
    SourceProcessor.new(text: 'Café CAFÉ', source_id: source.id).call
    blank = source.terms.first
    reviewed_at = 1.day.ago.change(usec: 0)
    progress = {
      success_count: 5, learnt_at: reviewed_at,
      last_reviewed_at: reviewed_at
    }
    blank.update!(**progress)
    legacy_blank = source.terms.create!(phrase: "cafe\u0301", learnt_at: reviewed_at)
    translated = source.terms.create!(phrase: 'CAFÉ', meaning: "cre\u0300me", **progress)
    expect(blank.reload).to have_attributes(**progress, meaning: nil, learnt: true)

    expect { import([{ source_id: source.id, phrase: 'café', meaning: ' crème ' }]) }
      .not_to change { [blank, legacy_blank, translated].map { |card| card.reload.attributes } }
    expect(response).to have_http_status(:created)
    expect(json_response).to be_empty

    untouched_cards = [legacy_blank, translated].map(&:attributes)
    rows = [
      { source_id: source.id, phrase: "CAFE\u0301", meaning: 'coffee shop' },
      { source_id: source.id, phrase: 'Café', meaning: 'coffee shop' },
      { source_id: source.id, phrase: 'café' }
    ]

    import(rows)

    expect(response).to have_http_status(:created)
    expect(json_response).to match([a_hash_including(
      id: blank.id, phrase: 'Café', meaning: 'coffee shop', learnt: false, observed_frequency: 2,
      success_count: 0, learnt_at: nil
    )])
    expect(blank.reload).to have_attributes(
      phrase: 'Café', meaning: 'coffee shop', success_count: 0,
      learnt: false, learnt_at: nil,
      last_reviewed_at: nil
    )
    expect([legacy_blank, translated].map { |card| card.reload.attributes }).to eq(untouched_cards)

    expect { import(rows) }.not_to change { blank.reload.attributes }

    expect(response).to have_http_status(:created)
    expect(json_response).to be_empty
    expect(source.terms.pluck(:id)).to contain_exactly(blank.id, legacy_blank.id, translated.id)
    expect(blank.reload.priority).to eq(2)
  end

  it 'skips blank rows for translated forms only within the destination source', :aggregate_failures do
    translated = source.terms.create!(phrase: 'Bank', meaning: 'institution', learnt_at: 1.day.ago,
                                      success_count: 4, last_reviewed_at: 1.day.from_now)
    saved_card = translated.reload.attributes
    other_source = user.sources.create!(title: 'Another dictionary')

    import([
      { source_id: source.id, phrase: ' BANK ', meaning: " \t", row_number: 4 },
      { source_id: other_source.id, phrase: 'BANK', meaning: nil, row_number: 5 },
      { source_id: source.id, phrase: 'bank', meaning: 'shore' },
      { source_id: source.id, phrase: 'Bank' }
    ])

    expect(response).to have_http_status(:created)
    expect(json_response).to match([
      a_hash_including(source_id: other_source.id, phrase: 'Bank', meaning: nil, learnt: false),
      a_hash_including(source_id: source.id, meaning: 'shore')
    ])
    expect(source.terms.pluck(:meaning)).to contain_exactly('institution', 'shore')
    expect(translated.reload.attributes).to eq(saved_card)
    expect(other_source.terms.sole).to have_attributes(meaning: nil, success_count: 0, observed_frequency: 1)
  end

  it 'fills a legacy card and adds a blank row without considering another account’s cards', :aggregate_failures do
    blank = source.terms.create!(phrase: 'Bank')
    foreign_source = create(:user).sources.create!(title: 'Another account')
    foreign_cards = [
      foreign_source.terms.create!(phrase: 'BANK', meaning: 'shore'),
      foreign_source.terms.create!(phrase: 'Tree', meaning: 'plant')
    ]
    original_foreign_attributes = foreign_cards.map(&:attributes)
    rows = [{ source_id: source.id, phrase: 'bank', meaning: 'shore' }, { source_id: source.id, phrase: 'tree' }]

    import(rows)

    expect(response).to have_http_status(:created)
    expect(json_response).to match([
      a_hash_including(id: blank.id, meaning: 'shore'),
      a_hash_including(phrase: 'Tree', meaning: nil)
    ])
    expect(blank.reload).to have_attributes(source_id: source.id, phrase: 'Bank')
    expect(foreign_cards.map { |card| card.reload.attributes }).to eq(original_foreign_attributes)

    import(rows)
    expect(response).to have_http_status(:created)
    expect(json_response).to be_empty
  end

  it 'returns the final state once when a later row fills a card from the same batch', :aggregate_failures do
    rows = [
      { source_id: source.id, phrase: 'Bank' },
      { source_id: source.id, phrase: 'BANK', meaning: 'institution' },
      { source_id: source.id, phrase: 'bank', meaning: 'shore' },
      { source_id: source.id, phrase: 'bank' }
    ]

    import(rows)

    expect(response).to have_http_status(:created)
    expect(json_response).to match([
      a_hash_including(phrase: 'Bank', meaning: 'institution'),
      a_hash_including(phrase: 'Bank', meaning: 'shore')
    ])
    expect(source.terms.pluck(:meaning)).to contain_exactly('institution', 'shore')
  end

  it 'keeps meaning-only manual creation available' do
    post '/api/v1/terms', params: { term: { meaning: 'Definition only', source_id: source.id } }, as: :json

    expect(response).to have_http_status(:created)
    expect(json_response.first).to include(phrase: nil, meaning: 'Definition only', observed_frequency: 1)
  end

  it 'accepts an explicit priority for a manually created card' do
    post '/api/v1/terms', params: { term: { phrase: 'High priority', source_id: source.id, priority: 8 } }, as: :json

    expect(response).to have_http_status(:created)
    expect(json_response.first).to include(phrase: 'High priority', priority: 8, observed_frequency: 8)
  end

  it 'rejects a fully empty manual card' do
    post '/api/v1/terms', params: { term: { phrase: ' ', meaning: '', source_id: source.id } }, as: :json

    expect(response).to have_http_status(:unprocessable_content)
    expect(source.terms).to be_empty
  end

  it 'resets priority when renaming or recreating a card', :aggregate_failures do
    frequencies = [{ key: 'king', occurrences: 2 }, { key: 'knight', occurrences: 1 }]
    post '/api/v1/text_imports', params: { source_id: source.id, frequencies: }, as: :json
    expect(response).to have_http_status(:ok)
    source_id = json_response.fetch(:id)
    get "/api/v1/sources/#{source_id}/terms"
    king_id = json_response[:data].first.fetch(:id)
    expect(json_response[:data]).to match([
      a_hash_including(phrase: 'King', observed_frequency: 2),
      a_hash_including(phrase: 'Knight', observed_frequency: 1)
    ])

    change_card(king_id, meaning: 'monarch')
    expect(json_response).to include(phrase: 'King', observed_frequency: 2)
    change_card(king_id, phrase: 'Knight')
    expect(json_response).to include(phrase: 'Knight', observed_frequency: 1)
    change_card(king_id, phrase: 'Queen')
    expect(json_response).to include(phrase: 'Queen', observed_frequency: 1)

    import([{ source_id: source_id, phrase: 'king', meaning: 'monarch' }])
    expect(json_response.first).to include(observed_frequency: 1)
    original = user.terms.find(json_response.first.fetch(:id))
    original.update!(learnt_at: 3.days.ago, success_count: 5, last_reviewed_at: 1.day.from_now)
    other = user.sources.create!(title: 'Other meanings')
    other.terms.create!(phrase: 'King', meaning: 'chief', learnt_at: 1.day.ago)
    foreign = create(:user).sources.create!(title: 'Another account')
    foreign.terms.create!(phrase: 'King', meaning: 'monarch', learnt_at: 1.day.ago)

    delete "/api/v1/terms/#{original.id}", as: :json
    expect(response).to have_http_status(:ok)
    import([{ source_id: source_id, phrase: 'KING', meaning: 'monarch' }])
    expect(response).to have_http_status(:created)
    expect(json_response.first).to include(observed_frequency: 1, learnt: false, learnt_at: nil,
                                           success_count: 0, last_reviewed_at: nil)
    expect(json_response.first.fetch(:id)).not_to eq(original.id)
  end

  def import(rows)
    post '/api/v1/terms', params: { terms: rows }, as: :json
  end

  def change_card(id, attributes)
    patch "/api/v1/terms/#{id}", params: { term: attributes }, as: :json
    expect(response).to have_http_status(:accepted)
  end
end
