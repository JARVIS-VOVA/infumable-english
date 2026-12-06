# frozen_string_literal: true

class Api::V1::SessionsController < ApplicationController
  MAX_PASSWORD_BYTES = ActiveModel::SecurePassword::MAX_PASSWORD_LENGTH_ALLOWED

  skip_before_action :authenticate_user!
  before_action :no_store
  rate_limit to: 10, within: 5.minutes, only: :create, with: :sign_in_rate_limited

  def create
    credentials = params.expect(session: %i[email password])
    email, password = credentials.values_at(:email, :password)
    if email.is_a?(String) && password.is_a?(String) && password.bytesize <= MAX_PASSWORD_BYTES
      user = User.where.not(password_digest: '').authenticate_by(email: email, password: password)
    end
    if user
      sign_in_account(user)
      return head :ok
    end
    render json: { error: 'Invalid email or password.' }, status: :unprocessable_content
  end

  def show
    user_session = current_user_session
    return head :unauthorized if user_session.nil? && refresh_user_session

    render json: { authenticated: user_session.present? }
  end

  def refresh
    cookie = refresh_cookie
    user_session = refresh_user_session(cookie)
    return head :unauthorized unless user_session

    write_account_cookies(user_session, cookie.last)
    head :no_content
  end

  def destroy
    user_session = current_user_session || refresh_user_session(allow_expired: true)
    expected_user_id = params[:expected_user_id].to_s
    if user_session
      if params.key?(:expected_user_id) && expected_user_id != user_session.user_id.to_s
        return head :conflict
      end

      UserSession.transaction do
        user_session.revoke!
        disable_browser_push(user_session.user_id)
      end
      clear_account_cookies
    elsif !AccountAccessToken::ID.match?(expected_user_id) || !disable_browser_push(expected_user_id)
      return head :unauthorized
    end
    head :ok
  end

  private

  def sign_in_rate_limited
    render json: { error: 'Too many sign-in attempts. Wait a few minutes and try again.' }, status: :too_many_requests
  end

  def disable_browser_push(user_id)
    subscription = params[:subscription]
    return false unless subscription.is_a?(ActionController::Parameters)

    proof = subscription.permit(:endpoint, keys: %i[p256dh auth])
    endpoint = proof[:endpoint]
    return false unless endpoint.is_a?(String) && !endpoint.include?("\0") &&
                        proof[:keys].is_a?(ActionController::Parameters)

    PushSubscription.disable_for_sign_out(user_id: user_id, endpoint: endpoint, keys: proof[:keys])
  end
end
