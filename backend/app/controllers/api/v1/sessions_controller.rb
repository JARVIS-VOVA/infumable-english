# frozen_string_literal: true

class Api::V1::SessionsController < ApplicationController
  skip_before_action :authenticate_user!, only: %i[create show]
  rate_limit to: 10, within: 5.minutes, only: :create, with: :sign_in_rate_limited

  def create
    @user = User.find_for_database_authentication(email: user_params[:email])
    if @user&.valid_password?(user_params[:password])
      disable_browser_push_subscription if current_user && current_user.id != @user.id
      sign_in_account(@user)
      return head :ok
    end
    render json: { error: I18n.t('devise.failure.not_found_in_database', authentication_keys: :email) },
           status: :unprocessable_content
  end

  def show
    render json: { authenticated: user_signed_in? }
  end

  def destroy
    disable_browser_push_subscription
    reset_session
    head :ok
  end

  private

  def sign_in_rate_limited
    render json: { error: 'Too many sign-in attempts. Wait a few minutes and try again.' }, status: :too_many_requests
  end

  def disable_browser_push_subscription
    return unless current_user

    scope = current_user.push_subscriptions
    subscriptions = scope.where(id: session.delete(:push_subscription_id))
    subscriptions = subscriptions.or(scope.where(endpoint: params[:push_endpoint])) if params[:push_endpoint].present?
    subscriptions.disable_for_sign_out
  end

  def user_params
    params.require(:session).permit(:email, :password)
  end
end
