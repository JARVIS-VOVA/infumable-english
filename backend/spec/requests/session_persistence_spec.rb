# frozen_string_literal: true

RSpec.describe 'Session persistence', type: :request do
  it 'keeps the user authenticated on requests after signing in' do
    user = create(:user, password: 'password123')

    post '/api/v1/sessions', params: { session: { email: user.email, password: 'password123' } }, as: :json
    expect(response).to have_http_status(:ok)

    get '/api/v1/current_user'
    expect(response).to have_http_status(:ok)
  end

  it 'rejects a stale tab schedule update after switching accounts in the same browser', :aggregate_failures do
    first_account = create(:user, password: 'password123', notification_interval_minutes: 120)
    second_account = create(:user, password: 'password123', notification_interval_minutes: 240)
    current_user_path = '/api/v1/current_user'

    post '/api/v1/sessions', params: { session: { email: first_account.email, password: 'password123' } }, as: :json
    get current_user_path, as: :json
    stale_user_id = json_response.fetch(:id)
    expect(stale_user_id).to eq(first_account.id)

    post '/api/v1/sessions', params: { session: { email: second_account.email, password: 'password123' } }, as: :json
    expect(response).to have_http_status(:ok)
    expect(response.headers.key?('Set-Cookie')).to be(true)
    stale_settings = { notification_interval_minutes: 480, notifications_enabled: false }
    expect do
      patch current_user_path, params: { expected_user_id: stale_user_id, user: stale_settings }, as: :json
    end.not_to change { [first_account, second_account].map { |user| user.reload.user_settings.attributes } }
    expect(response).to have_http_status(:conflict)
    expect(response.headers.key?('Set-Cookie')).to be(false)

    get current_user_path, as: :json
    expect(json_response).to include(id: second_account.id, notification_interval_minutes: 240, notifications_enabled: true)
    schedule = {
      notifications_enabled: false, notification_allowed_start_hour: 19, notification_allowed_end_hour: 7,
      time_zone: 'Europe/Kyiv'
    }
    patch current_user_path, params: { expected_user_id: second_account.id, user: schedule }, as: :json
    expect(response).to have_http_status(:ok)
    expect(response.headers.key?('Set-Cookie')).to be(false)
    expected_schedule = schedule.merge(id: second_account.id, notification_interval_minutes: 240)
    expect(json_response).to include(expected_schedule)
    expect(second_account.reload).to have_attributes(expected_schedule)

    get current_user_path, as: :json
    expect(json_response).to include(expected_schedule)
  end

  it 'persists an explicit interval after another write changes it during authentication', :aggregate_failures do
    account = create(:user, password: 'password123', notification_interval_minutes: 60)
    post '/api/v1/sessions', params: { session: { email: account.email, password: 'password123' } }, as: :json
    expect(response).to have_http_status(:ok)

    authenticated_session = account.user_sessions.sole
    expect(authenticated_session.user.notification_interval_minutes).to eq(60)
    User.find(account.id).update!(notification_interval_minutes: 120, notifications_enabled: false,
                                  time_zone: 'Europe/Kyiv')
    allow(UserSession).to receive(:active_at).and_wrap_original do |find_active, *args|
      find_active.call(*args).tap do |sessions|
        allow(sessions).to receive(:find_by).with(id: authenticated_session.id.to_s, user_id: account.id.to_s)
                                            .and_return(authenticated_session)
      end
    end

    patch '/api/v1/current_user', params: {
      expected_user_id: account.id, user: { notification_interval_minutes: 60 }
    }, as: :json

    expect(response).to have_http_status(:ok)
    expect(response.headers.key?('Set-Cookie')).to be(false)
    expected_schedule = {
      notification_interval_minutes: 60, notifications_enabled: false, time_zone: 'Europe/Kyiv'
    }
    expect(json_response).to include(expected_schedule)
    expect(account.reload).to have_attributes(expected_schedule)
  end
end
