# frozen_string_literal: true

module AccountAuthentication
  module Requests
    def sign_in(user)
      post '/api/v1/sessions', params: { session: { email: user.email, password: user.password } }, as: :json
      expect(response).to have_http_status(:ok)
    end
  end

  module Controllers
    def sign_in(user)
      user_session, = UserSession.start(user: user, user_agent: nil)
      cookies[ApplicationController.access_cookie_name] = AccountAccessToken.issue(user_session)
    end
  end
end

ActiveModel::SecurePassword.min_cost = true

RSpec.configure do |config|
  config.include AccountAuthentication::Requests, type: :request
  config.include AccountAuthentication::Controllers, type: :controller
end
