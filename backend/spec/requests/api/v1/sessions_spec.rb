# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'api/v1/sessions', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:auth_user) { nil }

  before { sign_in auth_user if auth_user }

  path '/api/v1/sessions' do
    post '#create' do
      tags 'Sessions'
      consumes 'application/json'
      parameter name: :session, in: :body, schema: {
        type: :object,
        properties: {
          session: {
            type: :object,
            properties: {
              email: { type: :string },
              password: { type: :string }
            },
            required: %w[email password]
          }
        },
        required: ['session']
      }

      response 200, 'session created' do
        let(:existing_user) { create(:user, password: 'password123') }
        let(:session) { { session: { email: " #{existing_user.email.upcase} ", password: 'password123' } } }

        run_test!
      end

      response 422, 'invalid credentials' do
        let(:session) { { session: { email: 'missing@example.com', password: 'invalid' } } }

        run_test!
      end
    end

    get '#show' do
      tags 'Sessions'
      produces 'application/json'

      response 200, 'authenticated' do
        let(:current_user) { create(:user) }
        let(:auth_user) { current_user }

        run_test! do |response|
          expect(json_response[:authenticated]).to be(true)
        end
      end

      response 200, 'not authenticated' do
        run_test! do |response|
          expect(json_response[:authenticated]).to be(false)
        end
      end
    end

    delete '#destroy' do
      tags 'Sessions'

      response 200, 'session destroyed' do
        let(:current_user) { create(:user) }
        let(:auth_user) { current_user }

        run_test!
      end

      response 401, 'unauthorized' do
        run_test!
      end
    end
  end

  describe 'sign-in rate limiting' do
    let(:user) { create(:user, password: 'password123') }

    it 'temporarily limits sign-in by IP and allows retries after the window' do
      10.times { login_from('192.0.2.10', password: 'incorrect') }

      login_from('192.0.2.10', password: user.password)
      expect(response).to have_http_status(:too_many_requests)

      login_from('192.0.2.11', password: user.password)
      expect(response).to have_http_status(:ok)

      travel 5.minutes + 1.second do
        login_from('192.0.2.10', password: user.password)
        expect(response).to have_http_status(:ok)
      end
    end

    def login_from(ip_address, password:)
      post '/api/v1/sessions', params: { session: { email: user.email, password: password } },
                               env: { 'REMOTE_ADDR' => ip_address }, as: :json
    end
  end
end
