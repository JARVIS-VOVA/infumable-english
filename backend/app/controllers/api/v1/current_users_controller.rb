# frozen_string_literal: true

class Api::V1::CurrentUsersController < ApplicationController
  NOTIFICATION_SCHEDULE_ATTRIBUTES = %i[
    notifications_enabled notifications_paused notification_interval_hours
    notification_allowed_start_hour notification_allowed_end_hour notification_time_zone
  ].freeze

  def show
    render json: UserBlueprint.render_as_hash(current_user), status: :ok
  end

  def update
    if params.key?(:expected_user_id)
      # NOTE: A late response must not overwrite the session cookie set by a newer sign-in.
      request.session_options[:skip] = true
      return render_account_changed if params[:expected_user_id].to_s != current_user.id.to_s
    end

    if update_current_user(current_user_params)
      return render json: UserBlueprint.render_as_hash(current_user), status: :ok
    end

    render json: { errors: current_user.errors.full_messages }, status: :unprocessable_content
  end

  private

  def update_current_user(attributes)
    return current_user.update(attributes) unless NOTIFICATION_SCHEDULE_ATTRIBUTES.any? { |name| attributes.key?(name) }

    # NOTE: Compare submitted schedule values with the persisted settings under the scheduler's account lock.
    current_user.with_learning_lock { current_user.update(attributes) }
  end

  def render_account_changed
    render json: { errors: ['The signed-in account changed. Review the current notification settings.'] },
           status: :conflict
  end

  def current_user_params
    params.require(:user).permit(:username, *NOTIFICATION_SCHEDULE_ATTRIBUTES)
  end
end
