# frozen_string_literal: true

RSpec.describe 'Source translations', type: :request do
  let(:owner) { create(:user, translation_language: 'pt-BR') }
  let(:source) { owner.sources.create!(title: 'Vocabulary') }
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
    expect(json_response).to eq(errors: ['Choose a connected key and a supported model.'])
    owner.update!(translation_language: nil)
    translate([term.id])
    expect(json_response).to eq(errors: ['Set your translation language in Settings before translating.'])
    expect(Net::HTTP).not_to have_received(:new)
  end

  it 'uses the selected key among entries for the same provider and the requested model', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    alternate_model = TranslationProvider::MODELS.last
    selected_key = owner.ai_provider_keys.create!(
      provider: 'groq', name: 'Work', default_model: alternate_model, api_key: 'work-provider-key'
    )
    term = source.terms.create!(phrase: 'Tree')
    allow(http).to receive(:request) do |request, &receive|
      expect(request['Authorization']).to eq('Bearer work-provider-key')
      expect(JSON.parse(request.body).fetch('model')).to eq(alternate_model)
      receive.call(completion([[term.id, 'árvore']], model: alternate_model))
    end

    translate([term.id], model: alternate_model, key_id: selected_key.id)

    expect(response).to have_http_status(:ok)
    expect(term.reload.meaning).to eq('árvore')
  end

  it 'refuses a key ID from another account before contacting the provider', :aggregate_failures do
    sign_in_account(owner)
    other_key = create(:user).ai_provider_keys.create!(
      provider: 'groq', name: 'Other', default_model: TranslationProvider::DEFAULT_MODEL, api_key: 'other-provider-key'
    )
    term = source.terms.create!(phrase: 'Tree')

    translate([term.id], key_id: other_key.id)

    expect(response).to have_http_status(:unprocessable_content)
    expect(Net::HTTP).not_to have_received(:new)
  end

  it 'estimates and translates a saved card with the Claude key and model', :aggregate_failures do
    sign_in_account(owner)
    model = TranslationProvider::CLAUDE_MODEL
    key = owner.ai_provider_keys.create!(provider: 'anthropic', name: 'Claude', default_model: model, api_key: secret)
    term = source.terms.create!(phrase: 'Tree')

    get "/api/v1/sources/#{source.id}/translation_cost_estimate",
        params: { expected_user_id: owner.id, provider_key_id: key.id, model: model, term_ids: [term.id] }
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(model: model, route: nil, estimate: include(at_output_limit_usd: be_positive))
    expect(Net::HTTP).not_to have_received(:new)

    content = { translations: [{ id: term.id, translation: 'árvore' }] }.to_json
    allow(http).to receive(:request).and_yield(json_http(model: model, type: 'message', role: 'assistant', stop_reason: 'end_turn',
                                                       content: [{ type: 'text', text: content }]))
    translate([term.id], model: model, key_id: key.id)

    expect(response).to have_http_status(:ok)
    expect(term.reload.meaning).to eq('árvore')
    expect(Net::HTTP).to have_received(:new).with('api.anthropic.com', 443, nil).once
    expect(http).to have_received(:request).once do |request|
      expect(request.path).to eq('/v1/messages')
      expect(request['x-api-key']).to eq(secret)
      expect(request['anthropic-version']).to eq(TranslationProvider::ANTHROPIC_VERSION)
      payload = JSON.parse(request.body, symbolize_names: true)
      expect(payload).to include(model: model, thinking: { type: 'disabled' }, max_tokens: TranslationProvider::MAX_OUTPUT_TOKENS)
      expect(payload.dig(:output_config, :format, :type)).to eq('json_schema')
      expect(JSON.parse(payload[:messages].sole[:content], symbolize_names: true)).to eq(
        target_language: 'pt-br', cards: [{ id: term.id, text: 'Tree' }]
      )
    end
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
    apply = source.terms.create!(phrase: "Don't", success_count: 3, learnt_at: 1.day.ago,
                                 last_reviewed_at: 1.day.from_now)
    skipped = source.terms.create!(phrase: 'BANKS', meaning: 'bancos', success_count: 2)
    missing = source.terms.create!(phrase: 'Water')
    untouched = source.terms.create!(phrase: 'Bank')
    allow(http).to receive(:request) do |request, &receive|
      expect(Source.current_transaction).not_to be_open
      expect(request['Authorization']).to eq("Bearer #{secret}")
      expect(request.path).to eq('/openai/v1/chat/completions')
      expect(prompt(request)).to eq(
        target_language: 'pt-br',
        cards: [{ id: apply.id, text: "Don't" }, { id: skipped.id, text: 'Banks' }, { id: missing.id, text: 'Water' }]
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
        meaning: 'Não faça',
        learnt: false, success_count: 0, learning_snapshot: be_present
      )),
      a_hash_including(id: skipped.id, outcome: 'applied', card: a_hash_including(
        meaning: 'edit', success_count: 0
      )),
      a_hash_including(id: missing.id, outcome: 'failed', card: a_hash_including(meaning: nil))
    ])
    expect(untouched.reload.meaning).to be_nil
    expect(http).to have_received(:request).once
  end

  it 'refreshes a shown card after translation and applies the open practice answer', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    card = source.terms.create!(phrase: 'Banks', success_count: 2, last_reviewed_at: 5.minutes.ago)
    other_card = source.terms.create!(phrase: 'Tree', success_count: 1, last_reviewed_at: 1.hour.from_now)
    practice_path = "/api/v1/sources/#{source.id}/practice"
    recall_path = "/api/v1/sources/#{source.id}/terms/#{card.id}/recall"
    post practice_path, as: :json
    before = json_response
    expect(before[:card]).to include(id: card.id, meaning: nil, success_count: 2)

    allow(http).to receive(:request).and_yield(completion([[card.id, 'bancos']]))
    translate([card.id])
    expect(response).to have_http_status(:ok)
    expect(card.reload).to have_attributes(success_count: 0, last_reviewed_at: nil)
    expect(other_card.reload).to have_attributes(success_count: 1)

    post practice_path, params: { previous_snapshot: before.fetch(:snapshot) }, as: :json
    updated = json_response
    expect(updated[:card]).to include(id: card.id, meaning: 'bancos',
                                      success_count: 0)
    expect(updated[:snapshot]).not_to eq(before[:snapshot])

    post recall_path, params: { snapshot: before.fetch(:snapshot), answer: 'remember' }, as: :json
    expect(response).to have_http_status(:ok)
    expect(card.reload.success_count).to eq(1)
  end

  it 'resumes the ordinary full practice set after renaming an already translated card', :aggregate_failures do
    sign_in_account(owner)
    card = source.terms.create!(phrase: 'Banks', meaning: 'bancos', success_count: 3,
                                learnt_at: 1.day.ago, last_reviewed_at: 5.minutes.ago)
    active_cards = Array.new(PracticeQueue::WORKING_SET_SIZE) do |index|
      source.terms.create!(phrase: "Tree #{index}", success_count: 1, last_reviewed_at: 1.hour.from_now)
    end
    practice_path = "/api/v1/sources/#{source.id}/practice"
    post practice_path, as: :json
    previous_snapshot = RecallSnapshot.issue(source: source, term: card, channel: 'web')

    patch "/api/v1/terms/#{card.id}", params: { term: { phrase: 'Bank' } }, as: :json
    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(phrase: 'Bank', success_count: 0)

    post practice_path, params: { previous_snapshot: }, as: :json
    expect(response).to have_http_status(:ok)
    expect(active_cards.map(&:id)).to include(json_response.dig(:card, :id))
    expect(json_response[:snapshot]).to be_present
    expect(card.reload.last_reviewed_at).to be_nil
  end

  it 'uses the current account language for every source and preserves canonical forms',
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

      patch "/api/v1/terms/#{manual.id}", params: {
        term: { phrase: 'BANKS', meaning: translations.fetch(:manual) }
      }, as: :json
      expect(response).to have_http_status(:accepted)
      expect(json_response).to include(meaning: translations.fetch(:manual))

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
      receive.call(completion([[manual_id, 'Replacement'], [generated_id, generated]]))
    end

    dictionaries.each do |dictionary, translations|
      selection = selections.fetch(dictionary)
      manual_id, generated_id = selection.pluck(:id)
      language = translations.fetch(:language)
      patch '/api/v1/current_user', params: { user: { translation_language: language } }, as: :json
      expect(response).to have_http_status(:ok)
      translate(cards: selection, source_id: dictionary.id)

      expect(response).to have_http_status(:ok)
      expect(prompts.last).to eq(target_language: language,
                                 cards: [{ id: manual_id, text: 'Banks' }, { id: generated_id, text: Term.canonical_phrase(expression) }])
      expect(json_response.fetch(:results)).to match([
        a_hash_including(id: manual_id, outcome: 'applied', card: a_hash_including(meaning: 'Replacement')),
        a_hash_including(id: generated_id, outcome: 'applied',
                         card: a_hash_including(meaning: translations.fetch(:generated)))
      ])
    end
    expect(prompts.size).to eq(2)

    dictionaries.each do |dictionary, translations|
      manual_id, generated_id = selections.fetch(dictionary).pluck(:id)
      expect(Term.find(manual_id).meaning).to eq('Replacement')
      expect(Term.find(generated_id))
        .to have_attributes(meaning: translations.fetch(:generated))
    end
  end

  it 'keeps canonical forms and shared import frequencies through AI and manual translation', :aggregate_failures do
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
    terms_path = "/api/v1/sources/#{source.id}/terms"
    get terms_path
    expect(response).to have_http_status(:ok)
    cards = json_response.fetch(:data)
    expect(cards.pluck(:phrase, :observed_frequency, :meaning)).to contain_exactly(
      ['King', 3, nil], ["Don't", 3, nil], ['Take off!', 1, nil]
    )
    selection = cards.index_by { |card| card.fetch(:id) }.values_at(*manual_ids).map { |card| card.slice(:id, :phrase) }
    expect(http).not_to have_received(:request)
    allow(http).to receive(:request) do |request, &receive|
      expect(prompt(request)).to eq(target_language: 'pt-br',
                                    cards: [{ id: manual_ids.first, text: "Don't" },
                                            { id: manual_ids.last, text: 'Take off!' }])
      receive.call(completion(manual_ids.zip(translations.values.pluck(:generated))))
    end

    translate(cards: selection)
    expect(response).to have_http_status(:ok)
    results = json_response.fetch(:results).index_by { |result| result.fetch(:id) }
    selection.each do |entry|
      id, phrase = entry.values_at(:id, :phrase)
      result = results.fetch(id)
      translation = translations.fetch(translations.keys.find { |input| Term.canonical_phrase(input) == phrase })
      expect(result).to include(outcome: 'applied', card: a_hash_including(
        phrase:, meaning: translation.fetch(:generated)
      ))
      patch "/api/v1/terms/#{id}", params: {
        term: { meaning: translation.fetch(:manual) }
      }, as: :json
      expect(response).to have_http_status(:accepted)
    end

    get terms_path
    expect(json_response.fetch(:data).pluck(:phrase, :observed_frequency, :meaning)).to contain_exactly(
      ['King', 3, nil], ["Don't", 3, 'Não faça isso'], ['Take off!', 1, 'Levante voo!']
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
    expect(json_response[:results].sole).to include(outcome: 'applied', card: a_hash_including(meaning: 'segundo resultado'))
    expect(term.reload).to have_attributes(meaning: 'segundo resultado')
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

  it 'stores the last result on the same selected card', :aggregate_failures do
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

    expect(json_response[:results].pluck(:outcome)).to eq(%w[applied applied])
    expect(json_response[:results].pluck(:card)).to match([
      a_hash_including(meaning: 'generated'),
      a_hash_including(phrase: 'Rivers', meaning: 'obsolete')
    ])
  end

  it 'saves the response even when the target language changes during generation', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    term = source.terms.create!(phrase: 'Water')
    allow(http).to receive(:request) do |_, &receive|
      owner.update!(translation_language: 'uk')
      receive.call(completion([[term.id, 'agua']]))
    end
    translate([term.id])

    expect(json_response[:results].sole).to include(outcome: 'applied')
    expect(term.reload.meaning).to eq('agua')
  end

  it 'uses the captured target language when settings change during provider preflight', :aggregate_failures do
    sign_in_account(owner)
    connect('openrouter')
    term = source.terms.create!(phrase: 'Water')
    allow(http).to receive(:request) do |request, &receive|
      if request.is_a?(Net::HTTP::Get)
        owner.update!(translation_language: 'uk')
        receive.call(route_catalog)
      else
        expect(prompt(request).fetch(:target_language)).to eq('pt-br')
        receive.call(completion([[term.id, 'água']]))
      end
    end
    translate([term.id], provider: 'openrouter')

    expect(response).to have_http_status(:ok)
    expect(term.reload.meaning).to eq('água')
    expect(owner.reload.translation_language).to eq('uk')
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
      AiProviderKey.where(id: connection.id).update_all("api_key = 'invalid ciphertext'")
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
    owner.ai_provider_keys.create!(provider: provider, name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: secret)
  end

  def translate(ids = [], cards: nil, provider: 'groq', account: owner, session: self, source_id: source.id, model: TranslationProvider::DEFAULT_MODEL, key_id: nil)
    cards ||= begin
      phrases = Term.where(id: ids.grep(Integer)).pluck(:id, :phrase).to_h
      ids.map { |id| { id: id, phrase: phrases[id].presence || 'Unavailable' } }
    end
    key_id ||= owner.ai_provider_keys.find_by(provider: provider)&.id
    session.post "/api/v1/sources/#{source_id}/translate",
                 params: { cards: cards, expected_user_id: account.id, provider_key_id: key_id, model: model }, as: :json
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

  def completion(translations, model: TranslationProvider::DEFAULT_MODEL)
    content = { translations: translations.map { |id, text| { id: id, translation: text } } }.to_json
    json_http(model: model,
              choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: content } }])
  end

  def json_http(body)
    result = Net::HTTPOK.new('1.1', '200', 'OK')
    result['Content-Type'] = 'application/json'
    allow(result).to receive(:read_body).and_yield(body.to_json)
    result
  end
end
