# frozen_string_literal: true

RSpec.describe Api::V1::CurrentUsersController, type: :controller do
  describe '#show' do
    let(:user) { create(:user) }

    before do
      sign_in(user)
      get :show
    end

    it 'returns ok' do
      expect(response).to have_http_status(:ok)
    end

    it 'returns current user id' do
      expect(json_response[:id]).to eq(user.id)
    end

    it 'returns current user email' do
      expect(json_response[:email]).to eq(user.email)
    end

    it 'returns current user username' do
      expect(json_response[:username]).to eq(user.username)
    end

    it 'returns the default notification interval and pause state' do
      expect(json_response).to include(notification_interval_hours: 1, notifications_paused: false)
    end
  end

  describe '#update' do
    let(:user) { create(:user, username: 'old_name') }

    before do
      sign_in(user)
    end

    it 'updates username' do
      patch :update, params: { user: { username: 'new_name' } }

      expect(user.reload.username).to eq('new_name')
    end

    it 'returns ok after username update' do
      patch :update, params: { user: { username: 'new_name' } }

      expect(response).to have_http_status(:ok)
    end

    it 'updates the signed-in account schedule without changing another account or other settings',
       :aggregate_failures do
      other_user = create(:user)
      patch :update, params: {
        id: other_user.id, user: { id: other_user.id, notification_interval_hours: 8, notifications_paused: true }
      }

      expect(response).to have_http_status(:ok)
      expect(json_response).to include(notification_interval_hours: 8, notifications_paused: true)
      expect(user.reload).to have_attributes(
        notification_interval_hours: 8, notifications_paused: true, notifications_enabled: true,
        notification_allowed_start_hour: 9, notification_allowed_end_hour: 21, notification_time_zone: 'UTC'
      )
      expect(other_user.reload).to have_attributes(notification_interval_hours: 1, notifications_paused: false)
    end

    it 'rejects unsupported intervals without changing the schedule', :aggregate_failures do
      patch :update, params: { user: { notification_interval_hours: 3, notifications_paused: true } }

      expect(response).to have_http_status(:unprocessable_content)
      expect(user.reload).to have_attributes(notification_interval_hours: 1, notifications_paused: false)
    end

    it 'returns unprocessable entity when username already exists' do
      create(:user, username: 'taken_name')

      patch :update, params: { user: { username: 'taken_name' } }

      expect(response).to have_http_status(:unprocessable_content)
    end

    it 'returns validation error when username already exists' do
      create(:user, username: 'taken_name')

      patch :update, params: { user: { username: 'taken_name' } }

      expect(json_response[:errors]).to include('Username has already been taken')
    end
  end
end
