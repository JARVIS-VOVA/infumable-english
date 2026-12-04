# frozen_string_literal: true

RSpec.describe 'Source translation errors', type: :request do
  let(:owner) { create(:user, translation_language: 'uk') }
  let(:source) { owner.sources.create!(title: 'Vocabulary') }
  let(:card) { source.terms.create!(phrase: 'Water') }
  let(:origin) { Rails.application.credentials.dig(:frontend_url) }

  before do
    post '/api/v1/sessions', params: { session: { email: owner.email, password: owner.password } }, as: :json
  end

  it 'exposes an explicit provider error and returns the sanitized message', :aggregate_failures do
    owner.ai_provider_keys.create!(provider: 'groq', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: 'stored-secret')
    http = instance_double(Net::HTTP).as_null_object
    allow(Net::HTTP).to receive(:new).and_return(http)
    allow(http).to receive(:request).and_raise(Net::ReadTimeout, 'upstream-secret')

    translate

    expect(response).to have_http_status(:service_unavailable)
    expect(response.headers['Translation-Error']).to eq('provider')
    expect(response.headers['Access-Control-Expose-Headers']).to include('Translation-Error')
    expect(json_response).to eq(errors: ['Groq could not be reached. Try translating again.'])
  end

  it 'marks request validation errors separately from provider errors', :aggregate_failures do
    translate

    expect(response).to have_http_status(:unprocessable_content)
    expect(response.headers['Translation-Error']).to eq('request')
    expect(json_response).to eq(errors: ['Choose a connected key and a supported model.'])
  end

  it 'marks an account conflict as a request error', :aggregate_failures do
    translate(expected_user_id: owner.id + 1)

    expect(response).to have_http_status(:conflict)
    expect(response.headers['Translation-Error']).to eq('request')
    expect(json_response).to eq(errors: ['The signed-in account changed. Reload the page to continue.'])
  end

  it 'marks a provider rate limit as a provider error', :aggregate_failures do
    owner.ai_provider_keys.create!(provider: 'groq', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: 'stored-secret')
    http = instance_double(Net::HTTP).as_null_object
    allow(Net::HTTP).to receive(:new).and_return(http)
    allow(http).to receive(:request).and_yield(Net::HTTPTooManyRequests.new('1.1', '429', 'upstream-secret'))

    translate

    expect(response).to have_http_status(:too_many_requests)
    expect(response.headers['Translation-Error']).to eq('provider')
    expect(json_response).to eq(errors: ['Groq rate limit reached. Try again when the limit resets.'])
  end

  def translate(expected_user_id: owner.id)
    post "/api/v1/sources/#{source.id}/translate",
         params: { cards: [{ id: card.id, phrase: card.phrase }], expected_user_id: expected_user_id,
                   provider_key_id: owner.ai_provider_keys.first&.id, model: TranslationProvider::DEFAULT_MODEL },
         headers: { 'Origin' => origin }, as: :json
  end
end
