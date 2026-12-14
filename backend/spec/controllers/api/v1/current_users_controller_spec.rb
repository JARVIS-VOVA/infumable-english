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

    it 'returns the default notification interval and enabled state' do
      expect(json_response).to include(
        notification_interval_minutes: 60, notifications_enabled: true,
        notification_translation_enabled: false, translation_language: nil
      )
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

    it 'saves and clears the account translation language', :aggregate_failures do
      patch :update, params: { user: { translation_language: ' PT-BR ' } }, as: :json
      expect(response).to have_http_status(:ok)
      expect(json_response).to include(translation_language: 'pt-br')
      expect(user.reload.translation_language).to eq('pt-br')

      patch :update, params: { user: { translation_language: nil } }, as: :json
      expect(response).to have_http_status(:ok)
      expect(user.reload.translation_language).to be_nil
    end

    it 'saves the notification translation preference', :aggregate_failures do
      patch :update, params: { user: { notification_translation_enabled: true } }, as: :json

      expect(response).to have_http_status(:ok)
      expect(json_response[:notification_translation_enabled]).to be(true)
      expect(user.reload.notification_translation_enabled).to be(true)
    end

    [12, true, ['pl'], { code: 'pl' }, 'Polish'].each do |value|
      it "rejects #{value.inspect} as a translation language" do
        username = user.username
        patch :update, params: { user: { translation_language: value, username: 'not_saved' } }, as: :json

        expect(response).to have_http_status(:unprocessable_content)
        expect(json_response[:errors]).to include(a_string_starting_with('Translation language'))
        expect(user.reload).to have_attributes(translation_language: nil, username: username)
      end
    end

    it 'updates the signed-in account schedule without changing another account or other settings',
       :aggregate_failures do
      other_user = create(:user)
      patch :update, params: {
        id: other_user.id, user: { id: other_user.id, notification_interval_minutes: 20, notifications_enabled: false }
      }

      expect(response).to have_http_status(:ok)
      expect(json_response).to include(notification_interval_minutes: 20, notifications_enabled: false)
      expect(user.reload).to have_attributes(
        notification_interval_minutes: 20, notifications_enabled: false,
        notification_allowed_start_hour: 9, notification_allowed_end_hour: 21, time_zone: 'UTC'
      )
      expect(other_user.reload).to have_attributes(notification_interval_minutes: 60, notifications_enabled: true)
    end

    it 'rejects unsupported intervals without changing the schedule', :aggregate_failures do
      patch :update, params: { user: { notification_interval_minutes: 14, notifications_enabled: false } }

      expect(response).to have_http_status(:unprocessable_content)
      expect(user.reload).to have_attributes(notification_interval_minutes: 60, notifications_enabled: true)
    end

    it 'saves UTC instead of rejecting an unsupported time zone', :aggregate_failures do
      patch :update, params: { user: { time_zone: 'Unknown/Zone' } }

      expect(response).to have_http_status(:ok)
      expect(json_response[:time_zone]).to eq('UTC')
      expect(user.reload.time_zone).to eq('UTC')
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
