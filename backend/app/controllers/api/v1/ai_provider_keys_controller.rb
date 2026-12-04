# frozen_string_literal: true

class Api::V1::AiProviderKeysController < ApplicationController
  use ParseSensitiveRequestParameters

  prepend_before_action :disable_caching_and_session_cookie
  before_action :verify_account

  def index
    render json: current_user.ai_provider_keys.order(:id).map { |connection| connection_payload(connection) }
  end

  def create
    connection = current_user.ai_provider_keys.build(key_details.merge(provider: params[:provider]))
    api_key = submitted_key
    return invalid_details(connection) unless connection.valid?
    return invalid_key unless api_key

    connection.save!
    verify_replacement(connection, api_key, status: :created)
  end

  def update
    connection = current_user.ai_provider_keys.find(params[:id])
    connection.assign_attributes(key_details)
    return invalid_details(connection) unless connection.valid?

    if request.request_parameters.key?('api_key')
      api_key = submitted_key
      return invalid_key unless api_key

      verify_replacement(connection, api_key)
    else
      connection = save_key_details(connection.id)
      render json: connection_payload(connection)
    end
  end

  def destroy
    current_user.ai_provider_keys.find(params[:id]).destroy!
    head :no_content
  end

  private

  def verify_replacement(connection, api_key, status: :ok)
    reserved_at = reserve_connection(connection)
    result = TranslationProviderKeyVerification.call(connection.provider, api_key)
    checked_at = Time.current
    attributes = {
      connection_status: result.to_s, last_checked_at: checked_at,
      updated_at: [checked_at, reserved_at].max
    }
    attributes.merge!(key_details.merge(api_key: api_key)) if result == :verified
    attempt = current_user.ai_provider_keys.where(id: connection.id, updated_at: reserved_at)
    if attempt.update_all(attributes).zero?
      return render_error('This verification was superseded by another key change.', :conflict)
    end
    unless result == :verified
      return render_verification_error(result, retained_connection_id: status == :created ? connection.id : nil)
    end

    connection.assign_attributes(attributes)
    render json: connection_payload(connection), status: status
  end

  def save_key_details(id)
    current_user.with_lock('FOR NO KEY UPDATE') do
      connection = current_user.ai_provider_keys.find(id)
      connection.update!(key_details.merge(updated_at: next_change_at(connection)))
      connection
    end
  end

  def reserve_connection(connection)
    current_user.with_lock('FOR NO KEY UPDATE') do
      current = current_user.ai_provider_keys.find(connection.id)
      current.update_columns(updated_at: next_change_at(current))
      current.reload.updated_at
    end
  end

  def next_change_at(connection)
    # NOTE: Reserve a unique timestamp even if requests land in the same database clock tick.
    [Time.current, connection.updated_at + Rational(1, 1_000_000)].max
  end

  def key_details
    params.slice(:name, :default_model).permit(:name, :default_model).to_h
  end

  def submitted_key
    raw_key = request.request_parameters['api_key']
    key = raw_key.strip if raw_key.is_a?(String)
    key if AiProviderKey::API_KEY_FORMAT.match?(key)
  end

  def invalid_details(connection)
    render json: { errors: connection.errors.full_messages }, status: :unprocessable_content
  end

  def invalid_key
    render_error('Enter a valid API key.', :unprocessable_content)
  end

  def connection_payload(connection)
    {
      id: connection.id, provider: connection.provider, name: connection.name,
      default_model: connection.default_model, connected: connection.api_key.present?,
      connection_status: connection.connection_status, last_checked_at: connection.last_checked_at
    }
  end

  def render_verification_error(result, retained_connection_id:)
    message, status = case result
    when :rejected
      ['The provider rejected this API key.', :unprocessable_content]
    when :restricted
      ['Use a standard OpenRouter API key for translation.', :unprocessable_content]
    else
      ['Could not verify the API key with the provider. Try again.', :service_unavailable]
    end
    payload = { errors: [message] }
    payload[:retained_connection_id] = retained_connection_id if retained_connection_id
    render json: payload, status: status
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

  def render_error(message, status)
    render json: { errors: [message] }, status: status
  end
end
