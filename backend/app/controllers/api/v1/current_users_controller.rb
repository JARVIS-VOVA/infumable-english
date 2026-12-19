# frozen_string_literal: true

class Api::V1::CurrentUsersController < ApplicationController
  LOCKED_SETTINGS_ATTRIBUTES = User::SETTINGS_ATTRIBUTES

  def show
    render json: UserBlueprint.render_as_hash(current_user), status: :ok
  end

  def update
    if params.key?(:expected_user_id)
      return render_account_changed if params[:expected_user_id].to_s != current_user.id.to_s
    end

    user_params = params.require(:user)
    raise ActionController::ParameterMissing, :user unless user_params.is_a?(ActionController::Parameters)
    if user_params.key?(:learning_threshold) && !valid_learning_threshold?(user_params[:learning_threshold])
      return render json: { errors: ['Learning threshold must be an integer of at least 3'] },
                    status: :unprocessable_content
    end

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

  def valid_learning_threshold?(value)
    threshold =
      case value
      when Integer then value
      when String then value.to_i if value.match?(/\A\d+\z/)
      end

    threshold&.between?(3, 2_147_483_647)
  end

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
