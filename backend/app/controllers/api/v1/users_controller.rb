# frozen_string_literal: true

class Api::V1::UsersController < ApplicationController
  skip_before_action :authenticate_user!, only: %i[index create show]

  def index
    users = User.all
    render json: PublicUserBlueprint.render_as_hash(users), status: :ok
  end

  def create
    no_store
    @user = User.new(user_params)
    created = User.transaction do
      next false unless @user.save

      sign_in_account(@user)
      true
    end
    return head :created if created

    render json: { errors: @user.errors.full_messages }, status: :unprocessable_content
  end

  def show
    user = User.find(params[:id])
    render json: PublicUserBlueprint.render_as_hash(user), status: :ok
  end

  private

  def user_params
    params.require(:user).permit(:email, :username, :password, :password_confirmation, :time_zone)
  end
end
