# frozen_string_literal: true

RSpec.describe 'API mutation origin checks', type: :request do
  let(:user) { create(:user, password: 'password123') }
  let(:session_params) { { session: { email: user.email, password: 'password123' } } }
  let(:source_params) { { source: { title: 'Vocabulary' } } }
  let(:frontend_origin) { Rails.application.credentials.dig(:frontend_url) }
  let(:api_origin) { 'https://api.example.test' }

  before do
    host! 'api.example.test'
    https!
  end

  it 'rejects cross-origin sign-in before issuing a session cookie' do
    post '/api/v1/sessions', params: session_params, headers: { 'Origin' => 'https://untrusted.example' }

    expect(response).to have_http_status(:forbidden)
    expect(response.headers['Set-Cookie']).to be_nil
  end

  context 'with a signed-in session' do
    before do
      post '/api/v1/sessions', params: session_params, headers: { 'Origin' => frontend_origin }, as: :json
    end

    it 'rejects a cross-origin form even when the browser sends a valid session cookie' do
      expect do
        post '/api/v1/sources', params: source_params, headers: { 'Origin' => 'https://untrusted.example' }
      end.not_to change(Source, :count)
      expect(response).to have_http_status(:forbidden)

      get '/api/v1/current_user'

      expect(response).to have_http_status(:ok)
    end

    it 'rejects a form without source headers' do
      post '/api/v1/sources', params: source_params

      expect(response).to have_http_status(:forbidden)
    end

    it 'rejects an opaque origin even with a trusted referer' do
      post '/api/v1/sources', params: source_params, as: :json,
                             headers: { 'Origin' => 'null', 'Referer' => "#{api_origin}/api-docs" }

      expect(response).to have_http_status(:forbidden)
    end

    it 'rejects JSON with cross-site fetch metadata and no origin' do
      post '/api/v1/sources', params: source_params, as: :json, headers: { 'Sec-Fetch-Site' => 'cross-site' }

      expect(response).to have_http_status(:forbidden)
    end

    it 'rejects a lookalike referer origin' do
      post '/api/v1/sources', params: source_params, headers: { 'Referer' => "#{api_origin}.untrusted.example/path" }

      expect(response).to have_http_status(:forbidden)
    end

    it 'rejects a malformed referer' do
      post '/api/v1/sources', params: source_params, headers: { 'Referer' => 'https://[invalid' }

      expect(response).to have_http_status(:forbidden)
    end

    it 'allows a credentialed bodyless POST from the configured frontend' do
      public_source = Source.create!(user: create(:user), title: 'Public source', is_public: true)

      post "/api/v1/sources/#{public_source.id}/clone",
           headers: { 'Origin' => frontend_origin, 'Sec-Fetch-Site' => 'cross-site' }

      expect(response).to have_http_status(:created)
      expect(response.headers['Access-Control-Allow-Origin']).to eq(frontend_origin)
      expect(response.headers['Access-Control-Allow-Credentials']).to eq('true')
    end

    it 'allows the same-origin Swagger client' do
      delete '/api/v1/sessions', headers: { 'Origin' => api_origin }

      expect(response).to have_http_status(:ok)
    end

    it 'accepts a trusted referer as the source of a form without an origin header' do
      post '/api/v1/sources', params: source_params, headers: { 'Referer' => "#{api_origin}/api-docs" }

      expect(response).to have_http_status(:created)
    end
  end
end
