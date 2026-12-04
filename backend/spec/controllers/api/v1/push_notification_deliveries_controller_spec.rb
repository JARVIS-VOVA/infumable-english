# frozen_string_literal: true

RSpec.describe Api::V1::PushNotificationDeliveriesController, type: :controller do
  describe '#index' do
    let(:user) { create(:user) }

    before { sign_in(user) }

    it 'returns paginated current user deliveries' do
      subscription = user.push_subscriptions.create!(
        endpoint: 'https://fcm.googleapis.com/fcm/send/subscription',
        p256dh: attributes_for(:push_subscription)[:p256dh],
        auth: attributes_for(:push_subscription)[:auth],
        last_seen_at: Time.current
      )
      user.push_notification_deliveries.create!(
        push_subscription: subscription,
        notification_type: 'test',
        status: 'sent',
        title: 'Infumable English',
        body: 'hello - привіт',
        url: '/terms?term_id=1',
        sent_at: Time.current
      )

      get :index

      expect(response).to have_http_status(:ok)
      expect(json_response[:data].size).to eq(1)
      expect(json_response[:meta][:total_count]).to eq(1)
    end
  end
end
