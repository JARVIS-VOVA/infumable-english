# frozen_string_literal: true

RSpec.describe 'Source translations', type: :request do
  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'Vocabulary', target_language: 'pt-BR', is_public: true) }
  let(:path) { "/api/v1/sources/#{source.id}/translate" }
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

  it 'validates the provider, card limit, saved selection, target language and key', :aggregate_failures do
    sign_in_account(owner)
    connect('groq')
    term = source.terms.create!(phrase: 'Banks')
    other_term = owner.sources.create!(title: 'Other').terms.create!(phrase: 'Other')
    meaning_only = source.terms.create!(meaning: 'Missing phrase')

    translate([term.id], provider: 'another')
    expect(response).to have_http_status(:unprocessable_content)

    [[], [term.id, term.id], [term.id, nil], [term.id.to_s], (1..21).to_a].each do |ids|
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

  def translate(ids = [], cards: nil, provider: 'groq', account: owner, session: self)
    cards ||= begin
      phrases = Term.where(id: ids.grep(Integer)).pluck(:id, :phrase).to_h
      ids.map { |id| { id: id, phrase: phrases[id].presence || 'Unavailable' } }
    end
    session.post path, params: { cards: cards, expected_user_id: account.id, provider: provider }, as: :json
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
