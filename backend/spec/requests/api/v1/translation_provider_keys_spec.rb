# frozen_string_literal: true

RSpec.describe 'Translation provider keys', type: :request do
  let(:account) { create(:user, password: 'password123') }
  let(:base_path) { '/api/v1/translation_provider_keys' }
  let(:api_key) { 'fake-groq-key-for-testing' }

  before { allow(TranslationProviderKeyVerification).to receive(:call).and_return(:verified) }

  it 'requires authentication before reading or changing keys', :aggregate_failures do
    get base_path, params: { expected_user_id: account.id }
    expect(response).to have_http_status(:unauthorized)

    put "#{base_path}/groq", params: { expected_user_id: account.id, api_key: api_key }, as: :json
    expect(response).to have_http_status(:unauthorized)

    delete "#{base_path}/groq", params: { expected_user_id: account.id }, as: :json
    expect(response).to have_http_status(:unauthorized)
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
  end

  it 'returns only connection states for the authenticated account', :aggregate_failures do
    log_in(account)
    account.translation_provider_keys.create!(provider: 'groq', api_key: api_key)
    create(:user).translation_provider_keys.create!(provider: 'openrouter', api_key: 'other-account-key')

    get base_path, params: { expected_user_id: account.id }

    expect(response).to have_http_status(:ok)
    expect(response.headers['Cache-Control']).to eq('no-store')
    expect(json_response).to eq([{ provider: 'groq', connected: true }, { provider: 'openrouter', connected: false }])
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
  end

  it 'verifies a submitted key and filters it from request instrumentation and responses', :aggregate_failures do
    log_in(account)
    logged_params = nil
    capture_params = ->(*event) { logged_params = event.last.fetch(:params) }

    ActiveSupport::Notifications.subscribed(capture_params, 'start_processing.action_controller') do
      put "#{base_path}/groq", params: { expected_user_id: account.id, api_key: " #{api_key} " }, as: :json
    end

    expect(response).to have_http_status(:ok)
    expect(json_response).to eq(provider: 'groq', connected: true)
    expect(logged_params).to be_empty
    expect(TranslationProviderKeyVerification).to have_received(:call).with('groq', api_key).once
    expect(account.translation_provider_keys.sole.api_key).to eq(api_key)
  end

  it 'rejects malformed JSON without logging its raw key at debug level', :aggregate_failures do
    log_in(account)
    logs = capture_rails_logs do
      put "#{base_path}/groq?expected_user_id=#{account.id}", params: %({"api_key":"#{api_key}"),
          headers: { 'CONTENT_TYPE' => 'application/json' }
    end

    expect(response).to have_http_status(:bad_request)
    expect(json_response).to eq(errors: ['Invalid request parameters.'])
    expect(logs).to include('Error occurred while parsing sensitive request parameters.')
    expect(logs).not_to include(api_key)
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
  end

  it 'excludes credentials from logs for unsupported parsed JSON shapes', :aggregate_failures do
    log_in(account)

    logs = capture_rails_logs do
      put "#{base_path}/groq", params: { expected_user_id: account.id, apiKey: api_key }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.body).not_to include(api_key)

      put "#{base_path}/groq?expected_user_id=#{account.id}", params: api_key.to_json,
          headers: { 'CONTENT_TYPE' => 'application/json' }
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.body).not_to include(api_key)
    end

    expect(logs).to include(%(Started PUT "#{base_path}"))
    expect(logs).not_to include(api_key, 'apiKey', '_json', 'expected_user_id')
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
  end

  it 'hides encoded query keys and bare query fragments before the request is logged', :aggregate_failures do
    log_in(account)
    logs = capture_rails_logs do
      ["api%5fkey=#{api_key}", api_key].each do |query_string|
        put "#{base_path}/groq?#{query_string}", params: { expected_user_id: account.id }, as: :json

        expect(response).to have_http_status(:unprocessable_content)
        expect(response.body).not_to include(api_key)
      end
    end

    expect(logs).to include(%(Started PUT "#{base_path}"))
    expect(logs).not_to include(api_key, 'api%5fkey')
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
  end

  it 'returns safe diagnostics for conflicting query types and invalid UTF-8', :aggregate_failures do
    log_in(account)
    query_strings = ["#{api_key}=plain&#{api_key}[]=array", "apiKey=#{api_key}%FF"]
    logs = capture_rails_logs do
      query_strings.each do |query_string|
        put "#{base_path}/groq?#{query_string}", params: { expected_user_id: account.id }, as: :json

        expect(response).to have_http_status(:bad_request)
        expect(json_response).to eq(errors: ['Invalid request parameters.'])
        expect(response.headers['Cache-Control']).to eq('no-store')
      end
    end

    expect(logs).to include('Error occurred while parsing sensitive request parameters.')
    expect(logs).not_to include(api_key, 'Invalid query parameters:')
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
  end

  it 'returns a safe not-found response for an unknown credential subroute', :aggregate_failures do
    logs = capture_rails_logs do
      put "#{base_path}/groq/#{api_key}", params: {}, as: :json
    end

    expect(response).to have_http_status(:not_found)
    expect(json_response).to eq(errors: ['Not Found'])
    expect(response.headers['Cache-Control']).to eq('no-store')
    expect(logs).to include(%(Started PUT "#{base_path}"))
    expect(logs).not_to include(api_key, 'ActionController::RoutingError')
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
  end

  it 'logs only safe diagnostics for exceptions elsewhere in a credential request', :aggregate_failures do
    log_in(account)
    allow(TranslationProviderKeyVerification).to receive(:call).and_raise(StandardError, "Unexpected key: #{api_key}")
    logs = capture_rails_logs do
      put "#{base_path}/groq", params: { expected_user_id: account.id, api_key: api_key }, as: :json
    end

    expect(response).to have_http_status(:internal_server_error)
    expect(json_response).to eq(errors: ['Internal Server Error'])
    expect(logs).to include('Translation provider request failed with StandardError (500).')
    expect(logs).not_to include(api_key)
  end

  it 'retains the normal logging policy for other routes' do
    log_in(account)
    logs = capture_rails_logs { get '/api/v1/current_user', params: { display: 'summary' } }

    expect(response).to have_http_status(:ok)
    expect(logs).to include('Started GET "/api/v1/current_user?display=summary"')
  end

  it 'rejects keys in the URL, malformed keys and unknown providers before verification', :aggregate_failures do
    log_in(account)

    put "#{base_path}/groq?api_key=#{api_key}", params: { expected_user_id: account.id }, as: :json
    expect(response).to have_http_status(:unprocessable_content)

    ['', "first\nsecond", 'x' * 513, { secret: api_key }].each do |invalid_key|
      put "#{base_path}/groq", params: { expected_user_id: account.id, api_key: invalid_key }, as: :json

      expect(response).to have_http_status(:unprocessable_content)
      expect(json_response).to eq(errors: ['Enter a valid API key.'])
    end

    put "#{base_path}/another-provider", params: { expected_user_id: account.id, api_key: api_key }, as: :json
    expect(response).to have_http_status(:not_found)
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
    expect(account.translation_provider_keys).to be_empty
  end

  failure_statuses = { rejected: :unprocessable_content, restricted: :unprocessable_content, unavailable: :service_unavailable }
  failure_statuses.each do |result, status|
    it "keeps the previous key when verification returns #{result}", :aggregate_failures do
      log_in(account)
      existing = account.translation_provider_keys.create!(provider: 'openrouter', api_key: 'existing-key')
      allow(TranslationProviderKeyVerification).to receive(:call).with('openrouter', api_key).and_return(result)

      put "#{base_path}/openrouter", params: { expected_user_id: account.id, api_key: api_key }, as: :json

      expect(response).to have_http_status(status)
      expect(response.body).not_to include(api_key, 'existing-key')
      expect(existing.reload.api_key).to eq('existing-key')
    end
  end

  it 'cleans up an unsuccessful initial verification' do
    log_in(account)
    allow(TranslationProviderKeyVerification).to receive(:call).with('groq', api_key).and_return(:rejected)

    put "#{base_path}/groq", params: { expected_user_id: account.id, api_key: api_key }, as: :json

    expect(response).to have_http_status(:unprocessable_content)
    expect(account.translation_provider_keys).to be_empty
  end

  [false, true].each do |connected|
    it "honors removal during #{connected ? 'replacement' : 'initial verification'}", :aggregate_failures do
      log_in(account)
      other_tab = open_session
      log_in(account, session: other_tab)
      account.translation_provider_keys.create!(provider: 'groq', api_key: 'existing-key') if connected

      allow(TranslationProviderKeyVerification).to receive(:call).with('groq', api_key) do
        other_tab.get base_path, params: { expected_user_id: account.id }
        expect(json_response(other_tab.response)).to include(provider: 'groq', connected: connected)

        other_tab.delete "#{base_path}/groq", params: { expected_user_id: account.id }, as: :json
        expect(other_tab.response).to have_http_status(:ok)
        expect(json_response(other_tab.response)).to eq(provider: 'groq', connected: false)
        :verified
      end

      put "#{base_path}/groq", params: { expected_user_id: account.id, api_key: api_key }, as: :json

      expect(response).to have_http_status(:conflict)
      expect(account.translation_provider_keys.reload).to be_empty
    end
  end

  it 'keeps the newer key when an older verification finishes later', :aggregate_failures do
    log_in(account)
    other_tab = open_session
    log_in(account, session: other_tab)
    newer_key = 'newer-groq-key'
    allow(TranslationProviderKeyVerification).to receive(:call).with('groq', api_key) do
      other_tab.put "#{base_path}/groq", params: { expected_user_id: account.id, api_key: newer_key }, as: :json
      expect(other_tab.response).to have_http_status(:ok)
      :verified
    end

    put "#{base_path}/groq", params: { expected_user_id: account.id, api_key: api_key }, as: :json

    expect(response).to have_http_status(:conflict)
    expect(account.translation_provider_keys.sole.api_key).to eq(newer_key)
  end

  it 'replaces an existing key and removes only the selected provider', :aggregate_failures do
    log_in(account)
    groq = account.translation_provider_keys.create!(provider: 'groq', api_key: 'existing-key')
    openrouter = account.translation_provider_keys.create!(provider: 'openrouter', api_key: 'other-provider-key')

    put "#{base_path}/groq", params: { expected_user_id: account.id, api_key: api_key }, as: :json
    expect(response).to have_http_status(:ok)
    expect(groq.reload.api_key).to eq(api_key)

    2.times do
      delete "#{base_path}/groq", params: { expected_user_id: account.id }, as: :json
      expect(response).to have_http_status(:ok)
      expect(json_response).to eq(provider: 'groq', connected: false)
    end
    expect(account.translation_provider_keys.sole).to eq(openrouter)
  end

  it 'keeps stale tabs from reading or changing another account’s settings', :aggregate_failures do
    first_account = create(:user, password: 'password123')
    log_in(first_account)
    first_account.translation_provider_keys.create!(provider: 'groq', api_key: 'first-account-key')

    second_account = create(:user, password: 'password123')
    log_in(second_account)
    second_account.translation_provider_keys.create!(provider: 'openrouter', api_key: 'second-account-key')

    get base_path, params: { expected_user_id: first_account.id }
    expect(response).to have_http_status(:conflict)

    put "#{base_path}/groq", params: { expected_user_id: first_account.id, api_key: api_key }, as: :json
    expect(response).to have_http_status(:conflict)

    delete "#{base_path}/openrouter", params: { expected_user_id: first_account.id }, as: :json
    expect(response).to have_http_status(:conflict)
    expect(response.headers).not_to have_key('Set-Cookie')
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
    expect(first_account.translation_provider_keys.sole.api_key).to eq('first-account-key')
    expect(second_account.translation_provider_keys.sole.api_key).to eq('second-account-key')
  end

  def log_in(user, session: self)
    session.post '/api/v1/sessions', params: { session: { email: user.email, password: 'password123' } }, as: :json
  end

  def capture_rails_logs
    log = StringIO.new
    logger = ActiveSupport::Logger.new(log, level: Logger::DEBUG)
    Rails.logger.broadcast_to(logger)
    yield
    log.string
  ensure
    Rails.logger.stop_broadcasting_to(logger)
  end
end
