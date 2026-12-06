# frozen_string_literal: true

class Api::V1::UserSessionsController < ApplicationController
  before_action :no_store

  def index
    sessions = current_user.user_sessions.active_at(Time.current).order(last_active_at: :desc, id: :desc)
    data = sessions.map do |user_session|
      { id: user_session.id, browser_name: user_session.browser_name, platform_name: user_session.platform_name,
        signed_in_at: user_session.signed_in_at, last_active_at: user_session.last_active_at,
        current: user_session.id == current_user_session.id }
    end
    render json: { data: data }
  end

  def destroy
    user_session = current_user.user_sessions.find(params[:id])
    user_session.revoke!
    clear_account_cookies if user_session.id == current_user_session.id
    head :no_content
  end

  def destroy_others
    return head :conflict if params.expect(:expected_user_id).to_s != current_user.id.to_s

    return head :unauthorized unless current_user_session.revoke_others!

    head :no_content
  end
end
