# frozen_string_literal: true

class Api::V1::TranslationProviderKeysController < ApplicationController
  use ParseSensitiveRequestParameters

  prepend_before_action :disable_caching_and_session_cookie
  before_action :verify_account
  before_action :verify_provider, only: %i[update destroy]

  def index
    connected_providers = current_user.translation_provider_keys.connected.pluck(:provider)
    providers = TranslationProviderKeyVerification::ENDPOINTS.keys.map do |provider|
      { provider: provider, connected: connected_providers.include?(provider) }
    end
    render json: providers
  end

  def update
    raw_key = request.request_parameters['api_key']
    api_key = raw_key.strip if raw_key.is_a?(String)
    unless api_key && TranslationProviderKey::API_KEY_FORMAT.match?(api_key)
      return render_error('Enter a valid API key.', :unprocessable_content)
    end

    attempt = reserve_verification
    result = TranslationProviderKeyVerification.call(params[:provider], api_key)
    if result == :verified
      if attempt.update_all(api_key: api_key, updated_at: Time.current).zero?
        return render_error('This verification was superseded by another key change.', :conflict)
      end

      render json: { provider: params[:provider], connected: true }
    else
      current_user.with_lock('FOR NO KEY UPDATE') { attempt.where(api_key: nil).delete_all }
      render_verification_error(result)
    end
  end

  def destroy
    current_user.with_lock('FOR NO KEY UPDATE') do
      current_user.translation_provider_keys.where(provider: params[:provider]).delete_all
    end
    render json: { provider: params[:provider], connected: false }
  end

  private

  def reserve_verification
    # NOTE: Reserve even the first key before the network call so deletion can cancel it.
    current_user.with_lock('FOR NO KEY UPDATE') do
      connections = current_user.translation_provider_keys
      connection = connections.find_or_create_by!(provider: params[:provider])
      connection.increment!(:verification_revision)
      connections.where(id: connection.id, verification_revision: connection.verification_revision)
    end
  end

  def render_verification_error(result)
    case result
    when :rejected
      render_error('The provider rejected this API key.', :unprocessable_content)
    when :restricted
      render_error('Use a standard OpenRouter API key for translation.', :unprocessable_content)
    else
      render_error('Could not verify the API key with the provider. Try again.', :service_unavailable)
    end
  end

  def disable_caching_and_session_cookie
    # NOTE: A late response must not overwrite a cookie from a more recent sign-in.
    request.session_options[:skip] = true
    response.headers['Cache-Control'] = 'no-store'
  end

  def verify_account
    return if params[:expected_user_id].to_s == current_user.id.to_s

    render_error('The signed-in account changed. Reload the page to continue.', :conflict)
  end

  def verify_provider
    return if TranslationProviderKeyVerification::ENDPOINTS.key?(params[:provider])

    head :not_found
  end

  def render_error(message, status)
    render json: { errors: [message] }, status: status
  end
end
