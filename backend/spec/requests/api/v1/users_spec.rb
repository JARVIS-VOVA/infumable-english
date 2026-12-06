# frozen_string_literal: true

require 'swagger_helper'
require 'securerandom'

RSpec.describe 'api/v1/users', type: :request do
  path '/api/v1/users' do
    get '#index' do
      tags 'Users'
      consumes 'application/json'

      response 200, 'successful return all users' do
        let!(:user) { create(:user) }
        run_test! do |response|
          expect(json_response.map { |item| item[:id] }).to include(user.id)
        end
      end
    end

    post '#create' do
      tags 'Users'
      consumes 'application/json'
      parameter name: :user, in: :body, schema: { '$ref' => '#/components/schemas/new_user' }

      response 201, 'account created and session started' do
        let(:email) { "email_#{SecureRandom.hex(4)}@example.com" }
        let(:username) { "username_#{SecureRandom.hex(4)}" }
        let(:password) { 'password' }
        let(:user) do
          {
            user: {
              email: " #{email.upcase} ",
              password: password,
              password_confirmation: password,
              username: username
            }
          }
        end

        run_test!(aggregate_failures: true) do
          created_user = User.find_by!(email: email)
          expect(created_user.authenticate_password(password)).to eq(created_user)
          expect(created_user.password_digest).not_to eq(password)

          get '/api/v1/current_user', as: :json
          expect(response).to have_http_status(:ok)
          expect(json_response).to include(id: created_user.id, email: email, username: username)

          delete '/api/v1/sessions', as: :json
          expect(response).to have_http_status(:ok)
          get '/api/v1/current_user', as: :json
          expect(response).to have_http_status(:unauthorized)

          post '/api/v1/sessions', params: { session: { email: email, password: password } }, as: :json
          expect(response).to have_http_status(:ok)
          get '/api/v1/current_user', as: :json
          expect(response).to have_http_status(:ok)
          expect(json_response[:id]).to eq(created_user.id)
        end
      end

      response '422', 'invalid request' do
        let(:user) { { user: { email: 'invalid' } } }
        run_test!
      end
    end
  end

  path '/api/v1/users/{id}' do
    get '#show' do
      tags 'Users'
      produces 'application/json'
      parameter name: :id, in: :path, type: :string

      response '200', 'user found' do
        schema type: :object, required: %w[id username], properties: { id: { type: :integer }, username: { type: :string } }

        let(:user) { create(:user) }
        let(:id) { user.id }

        run_test!
      end

      response '404', 'user not found' do
        let(:id) { 'invalid' }
        run_test!
      end
    end
  end
end
