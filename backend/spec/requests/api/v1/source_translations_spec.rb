# frozen_string_literal: true

RSpec.describe 'Source translations', type: :request do
  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'Vocabulary', target_language: 'pt-BR', is_public: true) }
  let(:http) { instance_double(Net::HTTP).as_null_object }
  let(:secret) { 'stored-provider-key-secret' }

  before { allow(Net::HTTP).to receive(:new).and_return(http) }

  it 'rejects unauthenticated readers and stale requests from another account before calling providers',
     :aggregate_failures do
    card = source.terms.create!(phrase: 'Banks')
    translate([card.id])
    expect(response).to have_http_status(:unauthorized)

    reader = create(:user)
    sign_in_account(reader)
    translate([card.id])
    expect(response).to have_http_status(:conflict)
    translate([card.id], account: reader)
    expect(response).to have_http_status(:not_found)
    expect(Net::HTTP).not_to have_received(:new)
  end

  it 'validates the provider, saved selection, target language and key', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    term = source.terms.create!(phrase: 'Banks')
    other_term = owner.sources.create!(title: 'Other').terms.create!(phrase: 'Other')
    meaning_only = source.terms.create!(meaning: 'Missing phrase')

    translate([term.id], provider: 'another')
    expect(response).to have_http_status(:unprocessable_content)

    [[], [term.id, term.id], [term.id, nil], [term.id.to_s]].each do |ids|
      translate(ids)
      expect(json_response).to eq(errors: ['Select 1 to 20 saved cards to translate.'])
    end

    translate(cards: [{ id: term.id }, { id: term.id, phrase: 'Banks' }])
    expect(json_response).to eq(errors: ['Select 1 to 20 saved cards to translate.'])
    translate([term.id, other_term.id])
    expect(json_response).to eq(errors: ['Choose saved cards with an English word or phrase from this source.'])
    translate([meaning_only.id])
    expect(response).to have_http_status(:conflict)

    translate([term.id], provider: 'openrouter')
    expect(json_response).to eq(errors: ['Connect your OpenRouter API key in Settings.'])
    source.update!(target_language: nil)
    translate([term.id])
    expect(json_response).to eq(errors: ['Set a target language for this source before translating.'])
    expect(Net::HTTP).not_to have_received(:new)
  end

  it 'translates exactly 20 selected cards and rejects 21 before generation', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    card_ids = Array.new(21) { |index| source.terms.create!(phrase: "Word #{index + 1}").id }
    selected = card_ids.first(20)
    translations = selected.index_with { |id| "Palavra #{id}" }
    allow(http).to receive(:request) do |request, &receive|
      expect(prompt(request).fetch(:cards).pluck(:id)).to match_array(selected)
      receive.call(completion(translations.to_a))
    end

    translate(card_ids)
    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response).to eq(errors: ['Select 1 to 20 saved cards to translate.'])
    expect(http).not_to have_received(:request)

    translate(selected)
    expect(response).to have_http_status(:ok)
    expect(json_response.fetch(:results).pluck(:id, :outcome)).to match_array(selected.map { |id| [id, 'applied'] })
    expect(source.terms.pluck(:id, :meaning).to_h).to eq(translations.merge(card_ids.last => nil))
    expect(http).to have_received(:request).with(instance_of(Net::HTTP::Post)).once
  end

  it 'sends precisely the manual selection, saves valid partial results and returns authoritative cards',
     :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    apply = source.terms.create!(phrase: "Don't", learning_score: 3, learnt_at: 1.day.ago,
                                 next_review_at: 1.day.from_now)
    skipped = source.terms.create!(phrase: 'BANKS', meaning: 'bancos', learning_score: 2)
    missing = source.terms.create!(phrase: 'Water')
    untouched = source.terms.create!(phrase: 'Bank')
    allow(http).to receive(:request) do |request, &receive|
      expect(Source.current_transaction).not_to be_open
      expect(request['Authorization']).to eq("Bearer #{secret}")
      expect(request.path).to eq('/openai/v1/chat/completions')
      expect(prompt(request)).to eq(
        target_language: 'pt-br',
        cards: [{ id: apply.id, text: "Don't" }, { id: skipped.id, text: 'BANKS' }, { id: missing.id, text: 'Water' }]
      )
      receive.call(completion([[apply.id, 'Não faça'], [skipped.id, 'edit'], [missing.id, 'água'],
                               [missing.id, 'oceano'], [untouched.id, 'outro']]))
    end

    translate([apply.id, skipped.id, missing.id])

    expect(response).to have_http_status(:ok)
    expect(response.headers['Cache-Control']).to eq('no-store')
    expect(response.headers['Set-Cookie']).to be_nil
    expect(json_response[:results]).to match([
      a_hash_including(id: apply.id, outcome: 'applied', card: a_hash_including(
        meaning: 'Não faça', automatic_translation: true, content_version: 1,
        learnt: false, learning_score: 0, learning_snapshot: be_present
      )),
      a_hash_including(id: skipped.id, outcome: 'skipped', card: a_hash_including(
        meaning: 'bancos', automatic_translation: false, learning_score: 2
      )),
      a_hash_including(id: missing.id, outcome: 'failed', card: a_hash_including(meaning: nil))
    ])
    expect(untouched.reload.meaning).to be_nil
    expect(http).to have_received(:request).once
  end

  it 'refreshes a shown card after translation and rejects its old practice answer', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    card = source.terms.create!(phrase: 'Banks', learning_score: 2, success_count: 2, next_review_at: 5.minutes.ago)
    other_card = source.terms.create!(phrase: 'Tree', learning_score: 1, success_count: 1, next_review_at: 1.hour.from_now)
    practice_path = "/api/v1/sources/#{source.id}/practice"
    recall_path = "/api/v1/sources/#{source.id}/terms/#{card.id}/recall"
    post practice_path, as: :json
    before = json_response
    expect(before[:card]).to include(id: card.id, content_version: 0, meaning: nil, learning_score: 2)

    allow(http).to receive(:request).and_yield(completion([[card.id, 'bancos']]))
    translate([card.id])
    expect(response).to have_http_status(:ok)
    expect(card.reload).to have_attributes(learning_score: 0, success_count: 0, next_review_at: nil)
    expect(other_card.reload).to have_attributes(learning_score: 1, success_count: 1)

    post practice_path, params: { previous_snapshot: before.fetch(:snapshot) }, as: :json
    updated = json_response
    expect(updated[:card]).to include(id: card.id, meaning: 'bancos', automatic_translation: true,
                                      content_version: 1, learning_score: 0)
    expect(updated[:snapshot]).not_to eq(before[:snapshot])

    post recall_path, params: { snapshot: before.fetch(:snapshot), answer: 'remember' }, as: :json
    expect(response).to have_http_status(:conflict)
    expect(card.reload.learning_score).to eq(0)
    post recall_path, params: { snapshot: updated.fetch(:snapshot), answer: 'remember' }, as: :json
    expect(response).to have_http_status(:ok)
    expect(card.reload.learning_score).to eq(1)
  end

  it 'previews the exact translated card without adding it to a full practice set', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    card = source.terms.create!(phrase: 'Banks', learning_score: 3, success_count: 3, learnt_at: 1.day.ago,
                                next_review_at: 5.minutes.ago)
    active_cards = Array.new(PracticeQueue::WORKING_SET_SIZE) do |index|
      source.terms.create!(phrase: "Tree #{index}", learning_score: 1, next_review_at: 1.hour.from_now)
    end
    practice_path = "/api/v1/sources/#{source.id}/practice"
    recall_path = "/api/v1/sources/#{source.id}/terms/#{card.id}/recall"
    post practice_path, as: :json
    expect(json_response[:card]).to include(id: card.id, learnt: true, meaning: nil)
    previous_snapshot = json_response.fetch(:snapshot)
    verifier = Rails.application.message_verifier(:recall_snapshot)
    legacy_fields = verifier.verified(previous_snapshot, purpose: RecallSnapshot::PURPOSE).first(8)
    legacy_snapshot = verifier.generate(legacy_fields, purpose: RecallSnapshot::PURPOSE)
    post practice_path, as: :json
    answered_snapshot = json_response.fetch(:snapshot)
    post recall_path, params: { snapshot: answered_snapshot, answer: 'remember' }, as: :json
    expect(response).to have_http_status(:ok)

    allow(http).to receive(:request).and_yield(completion([[card.id, 'bancos']]))
    translate([card.id])
    expect(response).to have_http_status(:ok)

    post practice_path, params: { previous_snapshot: }, as: :json
    preview = json_response
    expect(preview[:card]).to include(id: card.id, meaning: 'bancos', content_version: 1, learnt: false, learning_score: 0)
    expect(preview[:snapshot]).to be_nil
    expect(preview[:progress]).to include(learning_count: PracticeQueue::WORKING_SET_SIZE, new_count: 1)

    post recall_path, params: { snapshot: previous_snapshot, answer: 'remember' }, as: :json
    expect(response).to have_http_status(:conflict)

    post practice_path, params: { previous_snapshot: }, as: :json
    expect(json_response).to eq(preview)
    post practice_path, params: { previous_snapshot: 'invalid' }, as: :json
    expect(response).to have_http_status(:bad_request)
    [answered_snapshot, legacy_snapshot].each do |previous|
      post practice_path, params: { previous_snapshot: previous }, as: :json
      expect(active_cards.map(&:id)).to include(json_response.dig(:card, :id))
      expect(json_response[:snapshot]).to be_present
    end

    post practice_path, as: :json
    continuing = json_response
    expect(active_cards.map(&:id)).to include(continuing.dig(:card, :id))
    expect(continuing[:snapshot]).to be_present
    post practice_path, params: { previous_snapshot: continuing.fetch(:snapshot) }, as: :json
    expect(json_response.dig(:card, :id)).to eq(continuing.dig(:card, :id))
    expect(json_response[:snapshot]).to be_present
    expect(card.reload).to have_attributes(next_review_at: nil, last_reviewed_at: nil, learning_score: 0)
    expect(http).to have_received(:request).once
  end

  it 'resumes the ordinary full practice set after renaming an already translated card', :aggregate_failures do
    sign_in_account(owner)
    card = source.terms.create!(phrase: 'Banks', meaning: 'bancos', automatic_translation: true, learning_score: 3,
                                learnt_at: 1.day.ago, next_review_at: 5.minutes.ago)
    active_cards = Array.new(PracticeQueue::WORKING_SET_SIZE) do |index|
      source.terms.create!(phrase: "Tree #{index}", learning_score: 1, next_review_at: 1.hour.from_now)
    end
    practice_path = "/api/v1/sources/#{source.id}/practice"
    post practice_path, as: :json
    expect(json_response[:card]).to include(id: card.id, learnt: true, meaning: 'bancos')
    previous_snapshot = json_response.fetch(:snapshot)

    patch "/api/v1/terms/#{card.id}", params: { term: { phrase: 'Bank' }, expected_content_version: 0 }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(phrase: 'Bank', automatic_translation: true, content_version: 1, learning_score: 0)

    post practice_path, params: { previous_snapshot: }, as: :json
    expect(response).to have_http_status(:ok)
    expect(active_cards.map(&:id)).to include(json_response.dig(:card, :id))
    expect(json_response[:snapshot]).to be_present
    expect(card.reload.next_review_at).to be_nil
  end

  it 'uses the saved language and exact English forms for each source while preserving manual translations',
     :aggregate_failures do
    sign_in_account(owner)
    polish_source = owner.sources.create!(title: 'Polish vocabulary')
    dictionaries = {
      source => { language: 'uk', manual: 'береги', generated: 'Вони пішли, чи не так?' },
      polish_source => { language: 'pl', manual: 'brzegi', generated: 'Poszli, prawda?' }
    }
    expression = "They Went, Didn't They?"
    selections = dictionaries.to_h do |dictionary, translations|
      dictionary_path = "/api/v1/sources/#{dictionary.id}"
      manual = dictionary.terms.create!(phrase: 'BANKS')
      untranslated = dictionary.terms.create!(phrase: expression)

      patch dictionary_path, params: { source: { target_language: translations.fetch(:language) } }, as: :json
      expect(response).to have_http_status(:accepted)

      patch "/api/v1/terms/#{manual.id}", params: {
        term: { phrase: 'BANKS', meaning: translations.fetch(:manual) }, expected_content_version: manual.content_version
      }, as: :json
      expect(response).to have_http_status(:accepted)
      expect(json_response).to include(meaning: translations.fetch(:manual), automatic_translation: false)

      get "#{dictionary_path}/terms"
      expect(response).to have_http_status(:ok)
      cards = json_response.fetch(:data).index_by { |card| card.fetch(:id) }
      [dictionary, cards.values_at(manual.id, untranslated.id).map { |card| card.slice(:id, :phrase) }]
    end
    expect(http).not_to have_received(:request)

    connect('groq')
    translations_by_language = dictionaries.values.index_by { |translations| translations.fetch(:language) }
    prompts = []
    allow(http).to receive(:request) do |request, &receive|
      payload = prompt(request)
      prompts << payload
      manual_id, generated_id = payload.fetch(:cards).pluck(:id)
      generated = translations_by_language.fetch(payload.fetch(:target_language)).fetch(:generated)
      receive.call(completion([[manual_id, 'Unrequested replacement'], [generated_id, generated]]))
    end

    dictionaries.each do |dictionary, translations|
      selection = selections.fetch(dictionary)
      manual_id, generated_id = selection.pluck(:id)
      language = translations.fetch(:language)
      translate(cards: selection, source_id: dictionary.id)

      expect(response).to have_http_status(:ok)
      expect(prompts.last).to eq(target_language: language,
                                 cards: [{ id: manual_id, text: 'BANKS' }, { id: generated_id, text: expression }])
      expect(json_response.fetch(:results)).to match([
        a_hash_including(id: manual_id, outcome: 'skipped', card: a_hash_including(meaning: translations.fetch(:manual))),
        a_hash_including(id: generated_id, outcome: 'applied',
                         card: a_hash_including(meaning: translations.fetch(:generated), automatic_translation: true))
      ])
    end
    expect(prompts.size).to eq(2)

    dictionaries.each do |dictionary, translations|
      manual_id, generated_id = selections.fetch(dictionary).pluck(:id)
      expect(Term.find(manual_id)).to have_attributes(meaning: translations.fetch(:manual), automatic_translation: false)
      expect(Term.find(generated_id))
        .to have_attributes(meaning: translations.fetch(:generated), automatic_translation: true)
      expect(dictionary.reload.target_language).to eq(translations.fetch(:language))
    end
  end

  it 'keeps exact manual forms and shared import frequencies through AI and manual translation', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    translations = {
      'dON’T' => { generated: 'Não faça', manual: 'Não faça isso' },
      'tAKe Off!' => { generated: 'Decole!', manual: 'Levante voo!' }
    }
    manual_ids = translations.keys.map do |phrase|
      post '/api/v1/terms', params: { term: { source_id: source.id, phrase: } }, as: :json
      expect(response).to have_http_status(:created)
      json_response.sole.fetch(:id)
    end

    frequencies = [{ key: 'king', occurrences: 3 }, { key: "don't", occurrences: 2 }]
    post '/api/v1/text_imports', params: { source_id: source.id, frequencies: }, as: :json
    expect(response).to have_http_status(:ok)
    draft = json_response
    expect(draft.fetch(:words).pluck(:key, :phrase, :existing, :added_occurrences, :total_occurrences)).to contain_exactly(
      ['king', 'King', false, 3, 3], ["don't", "Don't", true, 2, 2]
    )
    post "/api/v1/text_imports/#{draft.fetch(:id)}/confirm",
         params: { selected_keys: ['king'] }, as: :json
    expect(response).to have_http_status(:ok)

    terms_path = "/api/v1/sources/#{source.id}/terms"
    get terms_path
    expect(response).to have_http_status(:ok)
    cards = json_response.fetch(:data)
    expect(cards.pluck(:phrase, :observed_frequency, :meaning)).to contain_exactly(
      ['King', 3, nil], ['dON’T', 2, nil], ['tAKe Off!', nil, nil]
    )
    selection = cards.index_by { |card| card.fetch(:id) }.values_at(*manual_ids).map { |card| card.slice(:id, :phrase) }
    expect(http).not_to have_received(:request)
    allow(http).to receive(:request) do |request, &receive|
      expect(prompt(request)).to eq(target_language: 'pt-br',
                                    cards: [{ id: manual_ids.first, text: 'dON’T' },
                                            { id: manual_ids.last, text: 'tAKe Off!' }])
      receive.call(completion(manual_ids.zip(translations.values.pluck(:generated))))
    end

    translate(cards: selection)
    expect(response).to have_http_status(:ok)
    results = json_response.fetch(:results).index_by { |result| result.fetch(:id) }
    selection.each do |entry|
      id, phrase = entry.values_at(:id, :phrase)
      result = results.fetch(id)
      translation = translations.fetch(phrase)
      expect(result).to include(outcome: 'applied', card: a_hash_including(
        phrase:, meaning: translation.fetch(:generated), automatic_translation: true
      ))
      patch "/api/v1/terms/#{id}", params: {
        term: { meaning: translation.fetch(:manual) }, expected_content_version: result.fetch(:card).fetch(:content_version)
      }, as: :json
      expect(response).to have_http_status(:accepted)
    end

    get terms_path
    expect(json_response.fetch(:data).pluck(:phrase, :observed_frequency, :meaning, :automatic_translation)).to contain_exactly(
      ['King', 3, nil, false], ['dON’T', 2, 'Não faça isso', false], ['tAKe Off!', nil, 'Levante voo!', false]
    )
    expect(http).to have_received(:request).once
  end

  it 'sends a separate generation POST when an overlapping click has already saved the term', :aggregate_failures do
    sign_in_account(owner)
    other_click = open_session
    sign_in_account(owner, session: other_click)
    connect('groq')
    connect('openrouter')
    term = source.terms.create!(phrase: 'Water')
    posts = []
    allow(http).to receive(:request) do |request, &receive|
      expect(Source.current_transaction).not_to be_open
      if request.is_a?(Net::HTTP::Get)
        translate([term.id], session: other_click)
        expect(json_response(other_click.response)[:results].sole[:outcome]).to eq('applied')
        receive.call(route_catalog)
      else
        posts << prompt(request)
        receive.call(completion([[term.id, posts.one? ? 'água' : 'segundo resultado']]))
      end
    end

    translate([term.id], provider: 'openrouter')

    expect(response).to have_http_status(:ok)
    expect(posts).to eq([{ target_language: 'pt-br', cards: [{ id: term.id, text: 'Water' }] }] * 2)
    expect(json_response[:results].sole).to include(outcome: 'skipped', card: a_hash_including(meaning: 'água'))
    expect(term.reload).to have_attributes(meaning: 'água', content_version: 1)
  end

  it 'rejects the exact phrase selected in an older tab after a second Rails session renames it',
     :aggregate_failures do
    sign_in_account(owner)
    editor = open_session
    sign_in_account(owner, session: editor)
    connect('groq')
    card = source.terms.create!(phrase: 'Banks')
    get "/api/v1/sources/#{source.id}/terms", params: { learnt: false }
    selection = json_response.fetch(:data).sole.slice(:id, :phrase)
    expect(selection).to eq(id: card.id, phrase: 'Banks')

    editor.patch "/api/v1/terms/#{card.id}", params: { term: { phrase: 'River' } }, as: :json
    expect(editor.response).to have_http_status(:accepted)
    translate(cards: [selection])

    expect(response).to have_http_status(:conflict)
    expect(json_response).to eq(errors: ['A selected card changed. Review the current words and select them again.'])
    expect(Net::HTTP).not_to have_received(:new)
    expect(card.reload).to have_attributes(phrase: 'River', meaning: nil)
  end

  it 'keeps edits made during POST and returns the current saved version', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    manual = source.terms.create!(phrase: 'Bank')
    changed = source.terms.create!(phrase: 'River')
    allow(http).to receive(:request) do |_, &receive|
      manual.update_card({ meaning: 'Manual' })
      changed.update_card({ phrase: 'Rivers' })
      receive.call(completion([[manual.id, 'generated'], [changed.id, 'obsolete']]))
    end
    translate([manual.id, changed.id])

    expect(json_response[:results].pluck(:outcome)).to eq(%w[skipped skipped])
    expect(json_response[:results].pluck(:card)).to match([
      a_hash_including(meaning: 'Manual', automatic_translation: false),
      a_hash_including(phrase: 'Rivers', meaning: nil)
    ])
  end

  it 'skips writes after the target language changes during generation', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    term = source.terms.create!(phrase: 'Water')
    allow(http).to receive(:request) do |_, &receive|
      source.update!(target_language: 'uk')
      source.update!(target_language: 'pt-br')
      receive.call(completion([[term.id, 'agua']]))
    end
    translate([term.id])

    expect(json_response[:results].sole).to include(outcome: 'skipped')
    expect(term.reload.meaning).to be_nil
  end

  it 'uses a newly saved language after skipping an outdated response and isolates manual edits', :aggregate_failures do
    sign_in_account(owner)
    editor = open_session
    sign_in_account(owner, session: editor)
    connect('groq')
    progress = {
      learning_score: 3, success_count: 4, learning_threshold: 3, rules_version: 1, spacing_step: 2,
      learnt_at: 2.days.ago, last_reviewed_at: 1.day.ago, last_notified_at: 3.hours.ago, next_review_at: 2.days.from_now
    }
    blank = source.terms.create!(phrase: 'Water')
    manual = source.terms.create!(phrase: 'Bank', meaning: 'banco', **progress)
    automatic = source.terms.create!(phrase: 'River', meaning: 'rio', automatic_translation: true, **progress)
    unselected = source.terms.create!(phrase: 'Lake')
    original_cards = [blank, manual, automatic, unselected].to_h { |card| [card.id, card.reload.attributes] }
    dictionary_path = "/api/v1/sources/#{source.id}"

    get "#{dictionary_path}/terms"
    expect(response).to have_http_status(:ok)
    cards = json_response.fetch(:data).index_by { |card| card.fetch(:id) }
    selection = cards.values_at(blank.id, manual.id, automatic.id).map { |card| card.slice(:id, :phrase) }
    provider_cards = selection.map { |card| { id: card.fetch(:id), text: card.fetch(:phrase) } }

    allow(http).to receive(:request) do |request, &receive|
      expect(prompt(request)).to eq(target_language: 'pt-br', cards: provider_cards)
      editor.patch dictionary_path, params: { source: { target_language: 'uk' } }, as: :json
      expect(editor.response).to have_http_status(:accepted)
      expect(json_response(editor.response)).to include(target_language: 'uk')
      receive.call(completion([[blank.id, 'água']]))
    end

    translate(cards: selection)

    expect(response).to have_http_status(:ok)
    expect(json_response.fetch(:results).pluck(:outcome)).to eq(%w[skipped skipped skipped])
    expect(blank.reload.attributes).to eq(original_cards.fetch(blank.id))
    expect(http).to have_received(:request).once

    allow(http).to receive(:request) do |request, &receive|
      expect(prompt(request)).to eq(target_language: 'uk', cards: provider_cards)
      receive.call(completion([[blank.id, 'вода'], [manual.id, 'банк'], [automatic.id, 'річка'], [unselected.id, 'озеро']]))
    end

    translate(cards: selection)

    expect(response).to have_http_status(:ok)
    expect(json_response.fetch(:results)).to match([
      a_hash_including(id: blank.id, outcome: 'applied',
                       card: a_hash_including(meaning: 'вода', automatic_translation: true, content_version: 1)),
      a_hash_including(id: manual.id, outcome: 'skipped', card: a_hash_including(meaning: 'banco')),
      a_hash_including(id: automatic.id, outcome: 'skipped', card: a_hash_including(meaning: 'rio'))
    ])
    expect(http).to have_received(:request).twice
    expect(blank.reload).to have_attributes(meaning: 'вода', automatic_translation: true, content_version: 1)
    [manual, automatic, unselected].each do |card|
      expect(card.reload.attributes).to eq(original_cards.fetch(card.id))
    end
    translated_blank = blank.attributes
    edit_version = cards.fetch(manual.id).fetch(:content_version)

    editor.patch "/api/v1/terms/#{manual.id}", params: {
      term: { phrase: 'Bank', meaning: 'банк' }, expected_content_version: edit_version
    }, as: :json

    expect(editor.response).to have_http_status(:accepted)
    expect(json_response(editor.response)).to include(meaning: 'банк', learnt: false, learning_score: 0,
                                                      content_version: edit_version + 1)
    expect(manual.reload).to have_attributes(
      meaning: 'банк', content_version: edit_version + 1, learning_score: 0, success_count: 0, learnt_at: nil,
      learning_threshold: nil, rules_version: nil, spacing_step: nil,
      next_review_at: nil, last_reviewed_at: nil, last_notified_at: nil
    )
    expect(blank.reload.attributes).to eq(translated_blank)
    [automatic, unselected].each { |card| expect(card.reload.attributes).to eq(original_cards.fetch(card.id)) }
  end

  it 'rejects a changed target language detected before the paid OpenRouter POST', :aggregate_failures do
    sign_in_account(owner)
    connect('openrouter')
    term = source.terms.create!(phrase: 'Water')
    allow(http).to receive(:request) do |_, &receive|
      source.update!(target_language: 'uk')
      receive.call(route_catalog)
    end
    translate([term.id], provider: 'openrouter')

    expect(response).to have_http_status(:conflict)
    expect(json_response).to eq(errors: ['The source language changed. Review the selection and try again.'])
    expect(http).to have_received(:request).with(instance_of(Net::HTTP::Get)).once
    expect(http).not_to have_received(:request).with(instance_of(Net::HTTP::Post))
  end

  it 'rejects a phrase changed during OpenRouter preflight before sending a generation POST',
     :aggregate_failures do
    sign_in_account(owner)
    connect('openrouter')
    term = source.terms.create!(phrase: 'Water')
    allow(http).to receive(:request) do |_, &receive|
      term.update_card({ phrase: 'River' })
      receive.call(route_catalog)
    end
    translate([term.id], provider: 'openrouter')

    expect(response).to have_http_status(:conflict)
    expect(json_response).to eq(errors: ['A selected card changed. Review the current words and select them again.'])
    expect(http).to have_received(:request).with(instance_of(Net::HTTP::Get)).once
    expect(http).not_to have_received(:request).with(instance_of(Net::HTTP::Post))
  end

  it 'fails closed when the encrypted credential changes during the request', :aggregate_failures do
    sign_in_account(owner)
    connection = connect('groq')
    term = source.terms.create!(phrase: 'Water')
    allow(http).to receive(:request) do |_, &receive|
      connection.update!(api_key: 'new-credential')
      receive.call(completion([[term.id, 'agua']]))
    end
    translate([term.id])

    expect(response).to have_http_status(:conflict)
    expect(json_response).to eq(errors: ['The Groq API key changed. Review it in Settings and try again.'])
    expect(term.reload.meaning).to be_nil
  end

  it 'reports a credential change safely if the stored key becomes unreadable during POST', :aggregate_failures do
    sign_in_account(owner)
    connection = connect('groq')
    term = source.terms.create!(phrase: 'Water')
    allow(http).to receive(:request) do |_, &receive|
      TranslationProviderKey.where(id: connection.id).update_all("api_key = 'invalid ciphertext'")
      receive.call(completion([[term.id, 'agua']]))
    end
    translate([term.id])

    expect(response).to have_http_status(:conflict)
    expect(response.body).not_to include('invalid ciphertext')
    expect(term.reload.meaning).to be_nil
  end

  it 'keeps unsupported OpenRouter routes from generating', :aggregate_failures do
    sign_in_account(owner)
    connect('openrouter')
    term = source.terms.create!(phrase: 'Water')
    allow(http).to receive(:request).and_yield(json_http(data: { id: TranslationProvider::DEFAULT_MODEL, endpoints: [] }))
    translate([term.id], provider: 'openrouter')

    expect(response).to have_http_status(:service_unavailable)
    expect(json_response).to eq(errors: ['OpenRouter could not confirm the Groq route for this model.'])
    expect(http).not_to have_received(:request).with(instance_of(Net::HTTP::Post))
  end

  it 'reports provider-specific errors without exposing credentials or automatically retrying', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    term = source.terms.create!(phrase: 'Water')
    allow(http).to receive(:request).and_yield(Net::HTTPTooManyRequests.new('1.1', '429', secret))
    translate([term.id])

    expect(response).to have_http_status(:too_many_requests)
    expect(json_response).to eq(errors: ['Groq rate limit reached. Try again when the limit resets.'])
    expect(response.body).not_to include(secret)
    expect(http).to have_received(:request).once

    allow(http).to receive(:request).and_raise(Net::ReadTimeout, secret)
    translate([term.id])
    expect(response).to have_http_status(:service_unavailable)
    expect(json_response).to eq(errors: ['Groq could not be reached. Try translating again.'])
    expect(http).to have_received(:request).twice
  end

  def sign_in_account(user, session: self)
    session.post '/api/v1/sessions', params: { session: { email: user.email, password: user.password } }, as: :json
  end

  def connect(provider)
    owner.translation_provider_keys.create!(provider: provider, api_key: secret)
  end

  def translate(ids = [], cards: nil, provider: 'groq', account: owner, session: self, source_id: source.id)
    cards ||= begin
      phrases = Term.where(id: ids.grep(Integer)).pluck(:id, :phrase).to_h
      ids.map { |id| { id: id, phrase: phrases[id].presence || 'Unavailable' } }
    end
    session.post "/api/v1/sources/#{source_id}/translate",
                 params: { cards: cards, expected_user_id: account.id, provider: provider }, as: :json
  end

  def prompt(request)
    payload = JSON.parse(request.body)
    expect(payload.fetch('model')).to eq(TranslationProvider::DEFAULT_MODEL)
    JSON.parse(payload.fetch('messages').last.fetch('content'), symbolize_names: true)
  end

  def route_catalog
    model = TranslationProvider::DEFAULT_MODEL
    endpoint = { tag: 'groq', model_id: model, max_completion_tokens: 65_536,
                 supported_parameters: TranslationProvider::OPENROUTER_PARAMETERS }
    json_http(data: { id: model, endpoints: [endpoint] })
  end

  def completion(translations)
    content = { translations: translations.map { |id, text| { id: id, translation: text } } }.to_json
    json_http(model: TranslationProvider::DEFAULT_MODEL,
              choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: content } }])
  end

  def json_http(body)
    result = Net::HTTPOK.new('1.1', '200', 'OK')
    result['Content-Type'] = 'application/json'
    allow(result).to receive(:read_body).and_yield(body.to_json)
    result
  end
end
