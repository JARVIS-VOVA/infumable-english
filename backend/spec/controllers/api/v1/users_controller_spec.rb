# frozen_string_literal: true

RSpec.describe Api::V1::UsersController, type: :controller do
  describe '#index' do
    let!(:user) { create(:user) }

    before do
      get :index
    end

    it 'status should be correct' do
      expect(response).to have_http_status(:ok)
    end

    it 'user should be present' do
      expect(json_response).to include(
        include(
          id: user.id,
          username: user.username
        )
      )
    end
  end

  describe '#create' do
    let(:user_data) { build(:user) }
    let(:created_user) { User.find_by!(email: user_data.email) }
    let(:user_params) do
      {
        user: {
          email: user_data.email,
          username: user_data.username,
          password: user_data.password
        }
      }
    end

    before do
      post :create, params: user_params
    end

    it 'status should be correct' do
      expect(response).to have_http_status(:created)
    end

    it 'creates an account and its initial login session' do
      expect(created_user).to have_attributes(email: user_data.email, username: user_data.username)
      expect(created_user.user_sessions.count).to eq(1)
    end

    context 'when the browser sends a time zone' do
      let(:user_params) { super().deep_merge(user: { time_zone: 'Europe/Kyiv' }) }

      it 'persists the time zone with the new account settings' do
        expect(response).to have_http_status(:created)
        expect(created_user.user_settings.time_zone).to eq('Europe/Kyiv')
      end
    end

    context 'when the browser sends an unsupported time zone' do
      let(:user_params) { super().deep_merge(user: { time_zone: 'Unknown/Zone' }) }

      it 'creates the account using UTC instead of rejecting registration' do
        expect(response).to have_http_status(:created)
        expect(created_user.user_settings.time_zone).to eq('UTC')
      end
    end
  end

  describe '#show' do
    let!(:user) { create(:user) }

    before do
      get :show, params: { id: user.id }
    end

    it 'status should be correct' do
      expect(response).to have_http_status(:ok)
    end

    it 'user should be present' do
      expect_json({
        id: user.id,
        username: user.username
      })
    end
  end
end
