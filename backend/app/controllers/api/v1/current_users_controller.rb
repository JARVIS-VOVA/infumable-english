# frozen_string_literal: true

class Api::V1::CurrentUsersController < ApplicationController
  LOCKED_SETTINGS_ATTRIBUTES = User::SETTINGS_ATTRIBUTES

  def show
    render json: UserBlueprint.render_as_hash(current_user), status: :ok
  end

  def update
    if params.key?(:expected_user_id)
      # NOTE: A late response must not overwrite the session cookie set by a newer sign-in.
      request.session_options[:skip] = true
      return render_account_changed if params[:expected_user_id].to_s != current_user.id.to_s
    end

    user_params = params.require(:user)
    raise ActionController::ParameterMissing, :user unless user_params.is_a?(ActionController::Parameters)
    language = user_params[:translation_language]
    unless language.nil? || language.is_a?(String)
      return render json: { errors: ['Translation language must be a language code or null'] },
                    status: :unprocessable_content
    end

    if update_current_user(user_params.permit(:username, *LOCKED_SETTINGS_ATTRIBUTES))
      return render json: UserBlueprint.render_as_hash(current_user), status: :ok
    end

    render json: { errors: current_user.errors.full_messages }, status: :unprocessable_content
  end

  private

  def update_current_user(attributes)
    return current_user.update(attributes) unless LOCKED_SETTINGS_ATTRIBUTES.any? { |name| attributes.key?(name) }

    # NOTE: Compare submitted schedule values with the persisted settings under the scheduler's account lock.
    current_user.with_learning_lock { current_user.update(attributes) }
  end

  def render_account_changed
    render json: { errors: ['The signed-in account changed. Review the current settings.'] },
           status: :conflict
  end
end
