# frozen_string_literal: true

RSpec.describe 'Translation provider keys', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:account) { create(:user, password: 'password123') }
  let(:base_path) { '/api/v1/ai_provider_keys' }
  let(:details) { { provider: 'groq', name: 'Personal', default_model: TranslationProvider::DEFAULT_MODEL } }
  let(:api_key) { 'fake-groq-key-for-testing' }

  before { allow(TranslationProviderKeyVerification).to receive(:call).and_return(:verified) }

  it 'requires authentication before reading or changing keys', :aggregate_failures do
    get base_path, params: { expected_user_id: account.id }
    expect(response).to have_http_status(:unauthorized)

    post base_path, params: details.merge(expected_user_id: account.id, api_key: api_key), as: :json
    expect(response).to have_http_status(:unauthorized)

    key = account.ai_provider_keys.create!(**details, api_key:)
    delete "#{base_path}/#{key.id}", params: { expected_user_id: account.id }, as: :json
    expect(response).to have_http_status(:unauthorized)
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
  end

  it 'returns only connection states for the authenticated account', :aggregate_failures do
    log_in(account)
    account.ai_provider_keys.create!(provider: 'groq', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: api_key)
    create(:user).ai_provider_keys.create!(provider: 'openrouter', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: 'other-account-key')

    get base_path, params: { expected_user_id: account.id }

    expect(response).to have_http_status(:ok)
    expect(response.headers['Cache-Control']).to eq('no-store')
    expect(json_response).to match([a_hash_including(provider: 'groq', name: 'Test key', connected: true)])
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
  end

  it 'verifies a submitted key and filters it from request instrumentation and responses', :aggregate_failures do
    log_in(account)
    logged_params = nil
    capture_params = ->(*event) { logged_params = event.last.fetch(:params) }

    ActiveSupport::Notifications.subscribed(capture_params, 'start_processing.action_controller') do
      post base_path, params: details.merge(expected_user_id: account.id, api_key: " #{api_key} "), as: :json
    end

    expect(response).to have_http_status(:created)
    expect(json_response).to include(provider: 'groq', connected: true, connection_status: 'verified', last_checked_at: be_present)
    expect(logged_params).to be_empty
    expect(TranslationProviderKeyVerification).to have_received(:call).with('groq', api_key).once
    expect(account.ai_provider_keys.sole.api_key).to eq(api_key)
  end

  it 'rejects malformed JSON without logging its raw key at debug level', :aggregate_failures do
    log_in(account)
    logs = capture_rails_logs do
      post "#{base_path}?expected_user_id=#{account.id}", params: %({"api_key":"#{api_key}"),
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
      post base_path, params: { expected_user_id: account.id, apiKey: api_key }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.body).not_to include(api_key)

      post "#{base_path}?expected_user_id=#{account.id}", params: api_key.to_json,
          headers: { 'CONTENT_TYPE' => 'application/json' }
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.body).not_to include(api_key)
    end

    expect(logs).to include(%(Started POST "#{base_path}"))
    expect(logs).not_to include(api_key, 'apiKey', '_json', 'expected_user_id')
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
  end

  it 'hides encoded query keys and bare query fragments before the request is logged', :aggregate_failures do
    log_in(account)
    logs = capture_rails_logs do
      ["api%5fkey=#{api_key}", api_key].each do |query_string|
        post "#{base_path}?#{query_string}", params: { expected_user_id: account.id }, as: :json

        expect(response).to have_http_status(:unprocessable_content)
        expect(response.body).not_to include(api_key)
      end
    end

    expect(logs).to include(%(Started POST "#{base_path}"))
    expect(logs).not_to include(api_key, 'api%5fkey')
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
  end

  it 'returns safe diagnostics for conflicting query types and invalid UTF-8', :aggregate_failures do
    log_in(account)
    query_strings = ["#{api_key}=plain&#{api_key}[]=array", "apiKey=#{api_key}%FF"]
    logs = capture_rails_logs do
      query_strings.each do |query_string|
        post "#{base_path}?#{query_string}", params: { expected_user_id: account.id }, as: :json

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
      post base_path, params: details.merge(expected_user_id: account.id, api_key: api_key), as: :json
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

    post "#{base_path}?api_key=#{api_key}", params: { expected_user_id: account.id }, as: :json
    expect(response).to have_http_status(:unprocessable_content)

    ['', "first\nsecond", 'x' * 513, { secret: api_key }].each do |invalid_key|
      post base_path, params: details.merge(expected_user_id: account.id, api_key: invalid_key), as: :json

      expect(response).to have_http_status(:unprocessable_content)
      expect(json_response).to eq(errors: ['Enter a valid API key.'])
    end

    post base_path, params: details.merge(expected_user_id: account.id, api_key: api_key, provider: 'another'), as: :json
    expect(response).to have_http_status(:unprocessable_content)
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
    expect(account.ai_provider_keys).to be_empty
  end

  failure_statuses = { rejected: :unprocessable_content, restricted: :unprocessable_content, unavailable: :service_unavailable }
  failure_statuses.each do |result, status|
    it "keeps the previous key when verification returns #{result}", :aggregate_failures do
      log_in(account)
      existing = account.ai_provider_keys.create!(provider: 'openrouter', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: 'existing-key')
      allow(TranslationProviderKeyVerification).to receive(:call).with('openrouter', api_key).and_return(result)

      put "#{base_path}/#{existing.id}", params: details.merge(expected_user_id: account.id, api_key: api_key), as: :json

      expect(response).to have_http_status(status)
      expect(response.body).not_to include(api_key, 'existing-key')
      expect(existing.reload.api_key).to eq('existing-key')
    end
  end

  it 'records an unsuccessful initial verification without storing the key', :aggregate_failures do
    log_in(account)
    allow(TranslationProviderKeyVerification).to receive(:call).with('groq', api_key).and_return(:rejected)

    post base_path, params: details.merge(expected_user_id: account.id, api_key: api_key), as: :json

    expect(response).to have_http_status(:unprocessable_content)
    connection = account.ai_provider_keys.sole
    expect(connection).to have_attributes(api_key: nil, connection_status: 'rejected', last_checked_at: be_a(Time))
    expect(json_response).to include(retained_connection_id: connection.id)
  end

  [false, true].each do |connected|
    it "honors removal during #{connected ? 'replacement' : 'initial verification'}", :aggregate_failures do
      log_in(account)
      other_tab = open_session
      log_in(account, session: other_tab)
      account.ai_provider_keys.create!(provider: 'groq', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: 'existing-key') if connected

      allow(TranslationProviderKeyVerification).to receive(:call).with('groq', api_key) do
        other_tab.get base_path, params: { expected_user_id: account.id }
        listed = json_response(other_tab.response).sole
        expect(listed).to include(provider: 'groq', connected: connected)

        other_tab.delete "#{base_path}/#{listed.fetch(:id)}", params: { expected_user_id: account.id }, as: :json
        expect(other_tab.response).to have_http_status(:no_content)
        :verified
      end

      arguments = { params: details.merge(expected_user_id: account.id, api_key: api_key), as: :json }
      if connected
        put "#{base_path}/#{account.ai_provider_keys.sole.id}", **arguments
      else
        post base_path, **arguments
      end

      expect(response).to have_http_status(:conflict)
      expect(account.ai_provider_keys.reload).to be_empty
    end
  end

  it 'keeps the newer verification even when both requests share a clock tick', :aggregate_failures do
    log_in(account)
    other_tab = open_session
    log_in(account, session: other_tab)
    newer_key = 'newer-groq-key'
    record = account.ai_provider_keys.create!(details.merge(api_key: 'initial-key'))
    allow(TranslationProviderKeyVerification).to receive(:call).with('groq', api_key) do
      other_tab.put "#{base_path}/#{record.id}", params: details.merge(expected_user_id: account.id, api_key: newer_key), as: :json
      expect(other_tab.response).to have_http_status(:ok)
      :verified
    end

    freeze_time do
      put "#{base_path}/#{record.id}", params: details.merge(expected_user_id: account.id, api_key: api_key), as: :json
    end

    expect(response).to have_http_status(:conflict)
    expect(account.ai_provider_keys.sole.api_key).to eq(newer_key)
  end

  it 'replaces and removes only the selected record even when another key uses the same provider', :aggregate_failures do
    log_in(account)
    groq = account.ai_provider_keys.create!(provider: 'groq', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: 'existing-key')
    other = account.ai_provider_keys.create!(details.merge(name: 'Work', api_key: 'other-key'))

    put "#{base_path}/#{groq.id}", params: details.merge(expected_user_id: account.id, api_key: api_key), as: :json
    expect(response).to have_http_status(:ok)
    expect(groq.reload.api_key).to eq(api_key)

    delete "#{base_path}/#{groq.id}", params: { expected_user_id: account.id }, as: :json
    expect(response).to have_http_status(:no_content)
    expect(account.ai_provider_keys.sole).to eq(other)
  end

  it 'updates the name and default model while retaining and not rechecking the saved key', :aggregate_failures do
    log_in(account)
    connection = account.ai_provider_keys.create!(details.merge(api_key: api_key))
    model = TranslationProvider::MODELS.last

    put "#{base_path}/#{connection.id}", params: { expected_user_id: account.id, name: 'Work', default_model: model }, as: :json

    expect(response).to have_http_status(:ok)
    expect(connection.reload).to have_attributes(name: 'Work', default_model: model, api_key: api_key)
    expect(json_response).to include(id: connection.id, name: 'Work', default_model: model, connected: true)
    expect(json_response).not_to have_key(:api_key)
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
  end

  it 'keeps stale tabs from reading or changing another account’s settings', :aggregate_failures do
    first_account = create(:user, password: 'password123')
    log_in(first_account)
    first_key = first_account.ai_provider_keys.create!(provider: 'groq', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: 'first-account-key')

    second_account = create(:user, password: 'password123')
    log_in(second_account)
    second_key = second_account.ai_provider_keys.create!(provider: 'openrouter', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: 'second-account-key')

    get base_path, params: { expected_user_id: first_account.id }
    expect(response).to have_http_status(:conflict)

    put "#{base_path}/#{first_key.id}", params: { expected_user_id: first_account.id, api_key: api_key }, as: :json
    expect(response).to have_http_status(:conflict)

    delete "#{base_path}/#{second_key.id}", params: { expected_user_id: first_account.id }, as: :json
    expect(response).to have_http_status(:conflict)
    expect(response.headers).not_to have_key('Set-Cookie')
    expect(TranslationProviderKeyVerification).not_to have_received(:call)
    expect(first_account.ai_provider_keys.sole.api_key).to eq('first-account-key')
    expect(second_account.ai_provider_keys.sole.api_key).to eq('second-account-key')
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
