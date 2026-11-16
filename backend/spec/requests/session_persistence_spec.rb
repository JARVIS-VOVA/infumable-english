# frozen_string_literal: true

RSpec.describe 'Session persistence', type: :request do
  it 'keeps the user authenticated on requests after signing in' do
    user = create(:user, password: 'password123')

    post '/api/v1/sessions', params: { session: { email: user.email, password: 'password123' } }, as: :json
    expect(response).to have_http_status(:ok)

    get '/api/v1/current_user'
    expect(response).to have_http_status(:ok)
  end
end
