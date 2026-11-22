# frozen_string_literal: true

RSpec.describe 'Text import confirmation', type: :request do
  let(:user) { create(:user) }
  let(:source) { user.sources.create!(title: 'Existing dictionary', is_public: true) }
  let(:path) { '/api/v1/text_imports' }

  before do
    host! 'api.example.test'
    https!
    authenticate(user)
  end

  it 'keeps a new public source private to the draft until confirmation and reuses its receipt', :aggregate_failures do
    expect do
      preview({ king: 2, jon: 1 }, source: { title: '  Imported books  ', is_public: true })
    end.not_to change(user.sources, :count)
    expect(response.headers['Cache-Control']).to include('no-store')
    preview = json_response
    expect(preview.fetch(:words)).to contain_exactly(
      { key: 'king', phrase: 'King', existing: false, added_occurrences: 2, total_occurrences: 2 },
      { key: 'jon', phrase: 'Jon', existing: false, added_occurrences: 1, total_occurrences: 1 }
    )
    id = preview.fetch(:id)

    confirm(id, ['king'])
    expect(response).to have_http_status(:ok)
    result = json_response
    source_id = result.fetch(:id)
    imported = user.sources.find(source_id)
    expect(imported).to have_attributes(title: 'Imported books', is_public: true)
    original_card = imported.terms.sole

    expect { confirm(id, ['king']) }.not_to change(user.sources, :count)
    expect(response).to have_http_status(:ok)
    expect(json_response).to eq(result)
    expect(imported.terms.sole).to eq(original_card)
    expect(original_card).to have_attributes(phrase: 'King', observed_frequency: 2)
    expect(imported.phrase_frequencies.pluck(:phrase_key, :occurrences)).to contain_exactly(['king', 2], ['jon', 1])
    expect(user.text_import_previews.find(id)).to have_attributes(inputs: {}, source_attributes: nil)

    original_card_id = original_card.id
    delete "/api/v1/terms/#{original_card_id}", as: :json
    expect(response).to have_http_status(:ok)
    confirm(id, [nil])
    expect(response).to have_http_status(:unprocessable_content)
    expect { confirm(id, %w[king jon]) }.not_to change(user.sources, :count)
    expect(json_response).to include(id: source_id)
    expect(imported.terms).to be_empty
    expect(imported.text_inputs).to be_empty
    delete "#{path}/#{id}"
    expect(response).to have_http_status(:conflict)

    repeated = preview({ king: 2, jon: 1 }, source_id:)
    expect(repeated.fetch(:words)).to include(
      a_hash_including(key: 'king', existing: false, added_occurrences: 2, total_occurrences: 4)
    )
    confirm(repeated.fetch(:id), ['king'])
    expect(response).to have_http_status(:ok)
    expect(imported.terms.sole).to have_attributes(phrase: 'King', observed_frequency: 4)
    expect(imported.terms.sole.id).not_to eq(original_card_id)

    imported.destroy!
    expect { confirm(id, ['king']) }.not_to change(user.sources, :count)
    expect(response).to have_http_status(:not_found)
  end

  it 'discards a new-source draft without saving a source, cards, or occurrences', :aggregate_failures do
    draft = preview({ king: 3, jon: 2 }, source: { title: 'Canceled dictionary', is_public: true })
    id = draft.fetch(:id)

    expect do
      delete "#{path}/#{id}"
      expect(response).to have_http_status(:no_content)
      confirm(id, ['king'])
      expect(response).to have_http_status(:not_found)
    end.not_to change { [user.sources.count, Term.count, SourcePhraseFrequency.count, SourceTextInput.count] }

    expect(user.sources).to be_empty
    expect(user.text_import_previews).to be_empty
  end

  it 'previews and saves distinct word forms with counts scoped to each source', :aggregate_failures do
    other_source = user.sources.create!(title: 'Another dictionary')
    translated = source.terms.create!(phrase: 'WORK', meaning: 'employment', learnt_at: 1.day.ago)
    keys = %w[work works worked]

    get "/api/v1/sources/#{source.id}"
    expect(json_response).to include(terms_count: 1, learnt_count: 1, unlearnt_count: 0, new_count: 0)

    first_preview = preview({ work: 3, works: 1, worked: 1 }, source_id: source.id)
    expect(first_preview.fetch(:words).pluck(:key, :existing, :total_occurrences)).to contain_exactly(
      ['work', true, 3], ['works', false, 1], ['worked', false, 1]
    )
    confirm(first_preview.fetch(:id), keys)
    expect(response).to have_http_status(:ok)

    second_preview = preview({ work: 4, works: 2, worked: 3 }, source_id: other_source.id)
    expect(second_preview.fetch(:words).pluck(:key, :existing, :added_occurrences, :total_occurrences)).to contain_exactly(
      ['work', false, 4, 4], ['works', false, 2, 2], ['worked', false, 3, 3]
    )
    confirm(second_preview.fetch(:id), keys)
    expect(response).to have_http_status(:ok)

    get "/api/v1/sources/#{source.id}"
    expect(json_response).to include(terms_count: 3, learnt_count: 1, unlearnt_count: 2, new_count: 2)

    get "/api/v1/sources/#{source.id}/terms"
    expect(json_response.fetch(:data).pluck(:phrase, :observed_frequency)).to contain_exactly(
      ['WORK', 3], ['Works', 1], ['Worked', 1]
    )
    expect(json_response.fetch(:data)).to include(a_hash_including(id: translated.id, meaning: 'employment', learnt: true))

    get "/api/v1/sources/#{other_source.id}/terms"
    expect(json_response.fetch(:data).pluck(:phrase, :observed_frequency)).to contain_exactly(
      ['Work', 4], ['Works', 2], ['Worked', 3]
    )
    expect(json_response.fetch(:data)).to include(a_hash_including(phrase: 'Work', meaning: nil, learnt: false))
  end

  it 'keeps manual card progress separate from observations in its source', :aggregate_failures do
    other_source = user.sources.create!(title: 'Another dictionary')
    matching_card = other_source.terms.create!(phrase: 'BANK', meaning: 'банк')
    terms_path = "/api/v1/sources/#{source.id}/terms"

    post '/api/v1/terms', params: { term: { source_id: source.id, phrase: 'Bank', meaning: 'банк' } }, as: :json
    expect(response).to have_http_status(:created)
    card_id = json_response.sole.fetch(:id)

    get terms_path
    expect(response).to have_http_status(:ok)
    card = json_response.fetch(:data).sole
    expect(card).to include(id: card_id, priority: 1, observed_frequency: nil, learning_score: 0, success_count: 0)

    post "#{terms_path}/#{card_id}/recall",
         params: { answer: 'remember', snapshot: card.fetch(:learning_snapshot), action_id: SecureRandom.uuid }, as: :json
    expect(response).to have_http_status(:ok)

    get terms_path
    expect(response).to have_http_status(:ok)
    reviewed = json_response.fetch(:data).sole.except(:learning_snapshot)
    expect(reviewed).to include(id: card_id, priority: 1, observed_frequency: nil, learning_score: 1, success_count: 1,
                                next_review_at: be_present)

    draft = preview({ bank: 4 }, source_id: source.id)
    expect(draft.fetch(:words)).to match([a_hash_including(key: 'bank', existing: true, total_occurrences: 4)])
    confirm(draft.fetch(:id), ['bank'])
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(id: source.id)

    get terms_path
    expect(response).to have_http_status(:ok)
    expect(json_response.fetch(:data).sole.except(:learning_snapshot)).to eq(reviewed.merge(observed_frequency: 4))

    get "/api/v1/sources/#{other_source.id}/terms"
    expect(response).to have_http_status(:ok)
    expect(json_response.fetch(:data).sole).to include(id: matching_card.id, observed_frequency: nil,
                                                       learning_score: 0, success_count: 0)
  end

  it 'adds the same counts on explicit re-import and preserves the existing card progress', :aggregate_failures do
    learnt_at = 1.day.ago.change(usec: 0)
    monarch = source.terms.create!(phrase: 'King', meaning: 'monarch', learnt_at:)
    chief = source.terms.create!(phrase: 'KING', meaning: 'chief')
    SourceProcessor.new(text: 'king king', source_id: source.id).call
    counts = { king: 3, jon: 2, winterfell: 1 }
    first = preview(counts, source_id: source.id)
    id = first.fetch(:id)
    expect(first.fetch(:words)).to contain_exactly(
      { key: 'king', phrase: 'King', existing: true, added_occurrences: 3, total_occurrences: 5 },
      { key: 'jon', phrase: 'Jon', existing: false, added_occurrences: 2, total_occurrences: 2 },
      { key: 'winterfell', phrase: 'Winterfell', existing: false, added_occurrences: 1, total_occurrences: 1 }
    )
    expect(monarch.observed_frequency).to eq(2)
    expect(source.text_inputs).to be_empty

    confirm(id, [])
    expect(response).to have_http_status(:ok)
    confirm(id, ['jon'])
    expect(response).to have_http_status(:ok)
    expect(monarch.reload).to have_attributes(learnt: true, learnt_at:, observed_frequency: 5, content_version: 0)
    expect(source.terms.pluck(:meaning)).to contain_exactly('monarch', 'chief')

    repeated = preview(counts, source_id: source.id)
    expect(repeated.fetch(:words)).to contain_exactly(
      a_hash_including(key: 'king', added_occurrences: 3, total_occurrences: 8),
      a_hash_including(key: 'jon', existing: false, added_occurrences: 2, total_occurrences: 4),
      a_hash_including(key: 'winterfell', existing: false, added_occurrences: 1, total_occurrences: 2)
    )
    confirm(repeated.fetch(:id), ['jon'])
    expect(response).to have_http_status(:ok)
    result = json_response
    jon = source.terms.find_by!(phrase: 'Jon')

    confirm(repeated.fetch(:id), ['jon'])
    expect(response).to have_http_status(:ok)
    expect(json_response).to eq(result)
    expect(source.terms.ids).to contain_exactly(monarch.id, chief.id, jon.id)
    expect(jon.observed_frequency).to eq(4)
    expect(monarch.reload.observed_frequency).to eq(8)
    expect(source.phrase_frequencies.pluck(:phrase_key, :occurrences)).to contain_exactly(
      ['king', 8], ['jon', 4], ['winterfell', 2]
    )
    expect(source.text_inputs).to be_empty
  end

  it 'adds earlier skipped occurrences to a returning card and preserves its progress on later imports', :aggregate_failures do
    first = preview({ jon: 2 }, source_id: source.id)
    expect(first.fetch(:words).pluck(:key, :existing, :added_occurrences, :total_occurrences)).to eq([['jon', false, 2, 2]])
    confirm(first.fetch(:id), [])
    expect(response).to have_http_status(:ok)
    expect(source.terms).to be_empty

    second = preview({ jon: 3 }, source_id: source.id)
    expect(second.fetch(:words).pluck(:key, :existing, :added_occurrences, :total_occurrences)).to eq([['jon', false, 3, 5]])
    confirm(second.fetch(:id), ['jon'])
    expect(response).to have_http_status(:ok)
    jon = source.terms.sole
    expect(jon).to have_attributes(phrase: 'Jon', observed_frequency: 5)

    jon.update!(meaning: 'Джон')
    jon.update!(learning_score: 3, success_count: 4, learnt_at: 1.day.ago, next_review_at: 1.day.from_now)
    saved_card = jon.reload.attributes
    third = preview({ jon: 1 }, source_id: source.id)
    expect(third.fetch(:words).pluck(:key, :existing, :added_occurrences, :total_occurrences)).to eq([['jon', true, 1, 6]])
    confirm(third.fetch(:id), ['jon'])
    expect(response).to have_http_status(:ok)
    expect(source.terms.sole.attributes).to eq(saved_card)
    expect(jon.reload.observed_frequency).to eq(6)
    expect(source.text_inputs).to be_empty
  end

  it 'rejects the old direct write and rejects confirmation with a missing or foreign selection', :aggregate_failures do
    expect do
      post '/api/v1/sources', params: { source: { title: 'Direct', text: 'Jon' } }, as: :json
    end.not_to change(user.sources, :count)
    expect(response).to have_http_status(:unprocessable_content)
    id = preview({ jon: 1 }, source_id: source.id).fetch(:id)
    post "#{path}/#{id}/confirm", params: {}, as: :json
    expect(response).to have_http_status(:unprocessable_content)
    confirm(id, ['forged'])
    expect(response).to have_http_status(:unprocessable_content)
    confirm(id, [nil])
    expect(response).to have_http_status(:unprocessable_content)
    expect(source.terms).to be_empty
    expect(source.phrase_frequencies).to be_empty
  end

  it 'rejects malformed JSON source ids before writing when a valid ID is present in the query', :aggregate_failures do
    expired = user.text_import_previews.create!(source:, created_at: 2.hours.ago)
    malformed_ids = [[source.id], [], { id: source.id }, {}, nil, '', true, source.id.to_f, source.id.to_s, 0, 2**63]

    expect do
      malformed_ids.each do |source_id|
        post "#{path}?source_id=#{source.id}",
             params: { source_id:, frequencies: rows(jon: 1) }, as: :json
        expect(response).to have_http_status(:bad_request), "expected HTTP 400 for #{source_id.inspect}"
      end
    end.not_to change(Source, :count)

    expect(user.text_import_previews).to contain_exactly(expired)
  end

  it 'rejects malformed, unnormalized, duplicate, and out-of-range word counts without creating a draft',
     :aggregate_failures do
    valid = { key: 'jon', occurrences: 2 }
    invalid = [nil, [], { jon: 2 }, [valid, nil], [valid, valid], [valid.merge(extra: true)]]
    invalid += [0, -1, true, nil, 1.0, '1', TextImportFrequencies::MAX_SAFE_INTEGER + 1].map do |count|
      [valid.merge(occurrences: count)]
    end
    invalid_words = ['', 'Jon', 'several words', 'don’t', 'word1', "cafe\u0301", "jon\n", "\uFFFF", '🙂', "'a", "a''b",
                     "\u0378", 'Ᲊ', "\u{1FAE9}", 'Œuvre', 'Їжак', 1]
    invalid += invalid_words.map do |key|
      [valid.merge(key:)]
    end

    invalid.each do |frequencies|
      post path, params: { source_id: source.id, frequencies: }, as: :json
      expect(response).to have_http_status(:bad_request)
    end
    expect(user.text_import_previews).to be_empty
    expect(source.phrase_frequencies).to be_empty
  end

  it 'accepts mixed Unicode word keys, long words, and exact counts independent of the total sum', :aggregate_failures do
    counts = { "don't" => 1, 'café' => 1, 'œuvre' => 2, 'їжак' => 2, 'ᲊ' => 2, ('é' * 200) => 1,
               'οσ' => TextImportFrequencies::MAX_SAFE_INTEGER }
    draft = preview(counts, source_id: source.id)
    expect(draft.fetch(:words).pluck(:key, :added_occurrences).to_h).to eq(counts)
    expect(draft.fetch(:words)).to include(a_hash_including(key: 'ᲊ', phrase: 'Ᲊ'))
    expect(user.text_import_previews.find(draft.fetch(:id)).inputs).to eq(counts)

    confirm(draft.fetch(:id), counts.keys)

    expect(response).to have_http_status(:ok)
    expect(source.terms.pluck(:normalized_phrase)).to match_array(counts.keys)
    expect(source.phrase_frequencies.pluck(:phrase_key, :occurrences).to_h).to eq(counts)
  end

  it 'omits word candidates with unclassified characters and confirms the remaining frequencies', :aggregate_failures do
    unrecognized = ["\u{10940}", "\u0378", "\u{1FAE9}"]
    draft = preview({ 'king' => 2, **unrecognized.index_with(1) }, source_id: source.id)
    expect(draft.fetch(:words).pluck(:key)).to eq(['king'])
    expect(user.text_import_previews.find(draft.fetch(:id)).inputs).to eq('king' => 2)

    confirm(draft.fetch(:id), ['king', *unrecognized])
    expect(response).to have_http_status(:unprocessable_content)

    confirm(draft.fetch(:id), ['king'])
    expect(response).to have_http_status(:ok)
    expect(source.terms.pluck(:phrase)).to eq(['King'])
    expect(source.phrase_frequencies.pluck(:phrase_key, :occurrences)).to eq([['king', 2]])
  end

  it 'rejects malformed rows even when they contain unclassified characters', :aggregate_failures do
    unsupported_key = "\u{10940}"
    malformed_keys = ["!#{unsupported_key}", "#{unsupported_key}'", "#{unsupported_key}🙂"]
    counts = malformed_keys.map { |key| rows('king' => 1, key => 1) }
    counts += [rows('king' => 1, unsupported_key => 0), rows('king' => 1) + (rows(unsupported_key => 1) * 2)]

    counts.each do |frequencies|
      post path, params: { source_id: source.id, frequencies: }, as: :json
      expect(response).to have_http_status(:bad_request)
    end
    expect(user.text_import_previews).to be_empty
  end

  it 'accepts clean word counts and rejects emoji and decorative marks in submitted keys', :aggregate_failures do
    counts = { 'king' => 2, 'café' => 1, 'a' => 2, 'שָׁלוֹם' => 1, 'किरण' => 1 }
    draft = preview(counts, source_id: source.id)
    expect(draft.fetch(:words).pluck(:key, :added_occurrences).to_h).to eq(counts)

    ["king\uFE0F", 'ℹ️', 'ℹ', "a\u20E3", "a\u{E0100}", "\uFE0F"].each do |decorated_key|
      post path, params: { source_id: source.id, frequencies: rows('king' => 2, decorated_key => 1) }, as: :json
      expect(response).to have_http_status(:bad_request)
    end
    expect(user.text_import_previews.pluck(:id)).to eq([draft.fetch(:id)])

    confirm(draft.fetch(:id), counts.keys)
    expect(response).to have_http_status(:ok)
    expect(source.phrase_frequencies.pluck(:phrase_key, :occurrences).to_h).to eq(counts)
  end

  it 'finds a pre-existing uppercase Tje card and attaches the frequency to its existing ID', :aggregate_failures do
    card = source.terms.create!(phrase: 'Ᲊ', meaning: 'Tje', learnt_at: 1.day.ago)
    expect(card.normalized_phrase).to eq('ᲊ')
    card.update_column(:normalized_phrase, 'Ᲊ')
    original_progress = card.reload.attributes.except('normalized_phrase')

    draft = preview({ 'ᲊ' => 2, 'king' => 1 }, source_id: source.id)
    expect(draft.fetch(:words)).to include(a_hash_including(key: 'ᲊ', existing: true))
    confirm(draft.fetch(:id), ['king'])

    expect(response).to have_http_status(:ok)
    expect(source.terms.count).to eq(2)
    expect(card.reload.attributes.except('normalized_phrase')).to eq(original_progress)
    expect(card.observed_frequency).to eq(2)
  end

  it 'rejects an inexact projected frequency during preparation or stale confirmation without saving any part',
     :aggregate_failures do
    maximum = TextImportFrequencies::MAX_SAFE_INTEGER
    draft = preview({ king: 1, jon: 2 }, source_id: source.id)
    baseline = preview({ jon: maximum - 1 }, source_id: source.id)
    confirm(baseline.fetch(:id), [])

    post path, params: { source_id: source.id, frequencies: rows(king: 1, jon: 2) }, as: :json
    expect(response).to have_http_status(:unprocessable_content)
    expect(user.text_import_previews.count).to eq(2)

    confirm(draft.fetch(:id), %w[king jon])
    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response.fetch(:errors).first).to include('too large to represent exactly')
    expect(source.phrase_frequencies.pluck(:phrase_key, :occurrences)).to eq([['jon', maximum - 1]])
    expect(source.terms).to be_empty
    expect(user.text_import_previews.find(draft.fetch(:id))).to have_attributes(
      confirmed_at: nil, inputs: { 'jon' => 2, 'king' => 1 }
    )
  end

  it 'accepts only the new JSON preview contract and a single destination', :aggregate_failures do
    post path, params: '{', headers: { 'Content-Type' => 'application/json' }
    expect(response).to have_http_status(:bad_request)
    post path, params: { source_id: source.id, text: 'Jon', frequencies: rows(jon: 1) }, as: :json
    expect(response).to have_http_status(:bad_request)
    post path, params: { source_id: source.id, files: ['raw.vtt'], frequencies: rows(jon: 1) }, as: :json
    expect(response).to have_http_status(:bad_request)
    post path, params: { source_id: source.id, source: { title: 'Other' }, frequencies: rows(jon: 1) }, as: :json
    expect(response).to have_http_status(:bad_request)
    post path, params: { source_id: source.id, text: 'Jon' }, headers: { 'Origin' => 'https://api.example.test' }
    expect(response).to have_http_status(:bad_request)
    expect(user.text_import_previews).to be_empty
  end

  it 'uses the previous counting rules for existing previews and leaves their legacy data intact', :aggregate_failures do
    SourceProcessor.apply(source, { 'jon' => 2 }, ['jon'])
    legacy_input = source.text_inputs.create!(fingerprint: 'counted', frequencies: { jon: 2 })
    legacy_draft = user.text_import_previews.create!(source:, inputs: { counted: { jon: 2 }, unseen: { king: 3 } })
    draft = preview({ jon: 2, king: 3 }, source_id: source.id)
    confirm(draft.fetch(:id), [])
    expect(response).to have_http_status(:ok)

    confirm(legacy_draft.id, %w[jon king])
    expect(response).to have_http_status(:ok)
    expect(source.phrase_frequencies.pluck(:phrase_key, :occurrences)).to contain_exactly(['jon', 4], ['king', 6])
    expect(source.terms.pluck(:phrase)).to contain_exactly('Jon', 'King')
    expect(source.text_inputs).to contain_exactly(legacy_input)
    expect(legacy_draft.reload).to have_attributes(confirmed_at: be_present, inputs: {})
  end

  it 'rejects expired previews without applying their counts', :aggregate_failures do
    draft = user.text_import_previews.create!(source:, inputs: { jon: 2 }, created_at: 2.hours.ago)

    confirm(draft.id, ['jon'])

    expect(response).to have_http_status(:not_found)
    expect(source.phrase_frequencies).to be_empty
    expect(source.terms).to be_empty
  end

  it 'uses JSON body attributes for a new source and ignores a query-only destination', :aggregate_failures do
    query = { source_id: source.id, source: { title: 'Query title', is_public: true },
              text: 'Query text', files: ['query.txt'] }.to_query
    endpoint = "#{path}?#{query}"

    post endpoint, params: { frequencies: rows(jon: 1) }, as: :json
    expect(response).to have_http_status(:bad_request)
    expect(user.text_import_previews).to be_empty

    post endpoint, params: { source: { title: 'Body title', is_public: false }, frequencies: rows(jon: 1) }, as: :json
    expect(response).to have_http_status(:ok)
    preview = json_response
    expect(preview[:words]).to match([a_hash_including(key: 'jon')])
    expect(user.sources).to contain_exactly(source)

    confirm(preview.fetch(:id), ['jon'])
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(title: 'Body title', is_public: false)
    expect(source.terms).to be_empty
    expect(source.phrase_frequencies).to be_empty
  end

  it 'lets only the owner cancel or confirm a draft, and rejects a canceled draft', :aggregate_failures do
    card = source.terms.create!(phrase: 'Jon', meaning: 'Name', learning_score: 2, next_review_at: 5.minutes.from_now)
    first = preview({ jon: 2 }, source_id: source.id)
    confirm(first.fetch(:id), [])
    expect(response).to have_http_status(:ok)
    original_card = card.reload.attributes

    draft = preview({ jon: 2, king: 1 }, source_id: source.id)
    expect(draft.fetch(:words).pluck(:key, :existing, :added_occurrences, :total_occurrences)).to contain_exactly(
      ['jon', true, 2, 4], ['king', false, 1, 1]
    )
    expect(card.observed_frequency).to eq(2)
    id = draft.fetch(:id)
    reader = create(:user)
    authenticate(reader)
    post path, params: { source_id: source.id, frequencies: rows(king: 1) }, as: :json
    expect(response).to have_http_status(:not_found)
    confirm(id, ['jon'])
    expect(response).to have_http_status(:not_found)
    delete "#{path}/#{id}"
    expect(response).to have_http_status(:not_found)
    authenticate(user)
    expect { delete "#{path}/#{id}" }.to change { user.text_import_previews.exists?(id) }.from(true).to(false)
    expect(response).to have_http_status(:no_content)
    confirm(id, ['jon'])
    expect(response).to have_http_status(:not_found)
    expect(source.terms.map(&:attributes)).to eq([original_card])
    expect(source.phrase_frequencies.pluck(:phrase_key, :occurrences)).to contain_exactly(['jon', 2])
    expect(source.text_inputs).to be_empty
  end

  it 'rolls back a failed new-source confirmation and leaves the same preview usable', :aggregate_failures do
    id = preview({ jon: 1 }, source: { title: 'Rollback' }).fetch(:id)
    invalid_term = Term.new
    invalid_term.validate
    allow(SourceProcessor).to receive(:apply).and_raise(ActiveRecord::RecordInvalid.new(invalid_term))

    expect { confirm(id, ['jon']) }.not_to change(user.sources, :count)
    expect(response).to have_http_status(:unprocessable_content)
    expect(SourceTextInput.count).to be_zero
    expect(user.text_import_previews.find(id).confirmed_at).to be_nil

    allow(SourceProcessor).to receive(:apply).and_call_original
    confirm(id, ['jon'])
    expect(response).to have_http_status(:ok)
  end

  it 'rolls back a failed extension and adds its counts once on retry', :aggregate_failures do
    first = preview({ jon: 2 }, source_id: source.id)
    confirm(first.fetch(:id), ['jon'])
    expect(response).to have_http_status(:ok)
    jon = source.terms.sole
    jon.update!(learning_score: 2, success_count: 3, next_review_at: 5.minutes.from_now)
    original_card = jon.reload.attributes

    batch = preview({ jon: 5, king: 1 }, source_id: source.id)
    expect(batch.fetch(:words).pluck(:key, :added_occurrences, :total_occurrences)).to eq([['jon', 5, 7], ['king', 1, 1]])
    id = batch.fetch(:id)
    pending_inputs = user.text_import_previews.find(id).inputs
    invalid_term = Term.new
    invalid_term.validate
    allow(SourceProcessor).to receive(:apply).and_wrap_original do |apply, *args|
      apply.call(*args)
      raise ActiveRecord::RecordInvalid, invalid_term
    end

    confirm(id, ['king'])
    expect(response).to have_http_status(:unprocessable_content)
    expect(source.phrase_frequencies.pluck(:phrase_key, :occurrences)).to eq([['jon', 2]])
    expect(source.terms.sole.attributes).to eq(original_card)
    expect(user.text_import_previews.find(id)).to have_attributes(confirmed_at: nil, inputs: pending_inputs)

    allow(SourceProcessor).to receive(:apply).and_call_original
    confirm(id, ['king'])
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(id: source.id)
    king = source.terms.find_by!(phrase: 'King')

    confirm(id, ['king'])
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(id: source.id)
    expect(user.sources.ids).to eq([source.id])
    expect(user.text_import_previews.find(id)).to have_attributes(confirmed_at: be_present, inputs: {})
    expect(source.terms.ids).to contain_exactly(jon.id, king.id)
    expect(jon.reload.attributes).to eq(original_card)
    expect(source.phrase_frequencies.pluck(:phrase_key, :occurrences)).to contain_exactly(['jon', 7], ['king', 1])
    expect(source.text_inputs).to be_empty
  end

  def confirm(id, selected_keys)
    post "#{path}/#{id}/confirm", params: { selected_keys: }, as: :json
  end

  def authenticate(account)
    post '/api/v1/sessions', params: { session: { email: account.email, password: account.password } }, as: :json
    expect(response).to have_http_status(:ok)
  end

  def preview(counts, **destination)
    post path, params: destination.merge(frequencies: rows(counts)), as: :json
    expect(response).to have_http_status(:ok)
    json_response
  end

  def rows(counts)
    counts.map { |key, occurrences| { key: key.to_s, occurrences: } }
  end
end
