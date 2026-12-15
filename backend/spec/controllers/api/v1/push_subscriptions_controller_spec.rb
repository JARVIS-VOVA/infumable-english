# frozen_string_literal: true

RSpec.describe Api::V1::PushSubscriptionsController, type: :controller do
  let(:user) { create(:user) }

  before { sign_in(user) }

  describe '#index' do
    it 'returns current user push subscriptions' do
      subscription = user.push_subscriptions.create!(
        endpoint: 'https://fcm.googleapis.com/fcm/send/subscription',
        p256dh: attributes_for(:push_subscription)[:p256dh],
        auth: attributes_for(:push_subscription)[:auth],
        enabled: true,
        last_seen_at: Time.current
      )

      get :index

      expect(response).to have_http_status(:ok)
      expect(json_response[:data].pluck(:id)).to include(subscription.id)
    end

    it 'reports the last delivery attempt from the journal for each subscription' do
      subscription = create(:push_subscription, user: user, updated_at: 2.hours.ago)
      unused_subscription = create(:push_subscription, user: user, updated_at: 30.minutes.ago)
      details = { user: user, title: 'Test', body: 'test', url: '/terms', notification_type: 'test' }
      subscription.push_notification_deliveries.create!(**details, status: 'sent', sent_at: 1.hour.ago)
      subscription.push_notification_deliveries.create!(
        **details, status: 'failed', sent_at: 1.minute.ago, metadata: { error_message: 'timeout' }
      )

      get :index

      devices = json_response[:data].index_by { |device| device[:id] }
      expect(devices.keys).to eq([subscription.id, unused_subscription.id])
      expect(devices[subscription.id]).to include(last_delivery_status: 'failed', last_delivery_error: 'timeout')
      expect(devices[unused_subscription.id]).to include(last_delivery_status: nil, last_delivery_error: nil)
    end
  end

  describe '#vapid_public_key' do
    it 'returns configured public key' do
      get :vapid_public_key

      expect(response).to have_http_status(:ok)
      expect(json_response[:public_key]).to eq(WebPushConfig.public_key)
    end
  end

  describe '#create' do
    let(:subscription_params) do
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/subscription',
        keys: {
          p256dh: attributes_for(:push_subscription)[:p256dh],
          auth: attributes_for(:push_subscription)[:auth]
        }
      }
    end

    it 'creates subscription for current user' do
      post :create, params: { subscription: subscription_params }

      expect(user.push_subscriptions.where(endpoint: subscription_params[:endpoint])).to exist
    end

    it 'enables subscription when it is saved' do
      post :create, params: { subscription: subscription_params }

      expect(user.push_subscriptions.find_by(endpoint: subscription_params[:endpoint])).to be_enabled
    end

    it 'returns created status' do
      post :create, params: { subscription: subscription_params }

      expect(response).to have_http_status(:created)
    end

    it 'rejects private endpoints' do
      subscription_params[:endpoint] = 'https://127.0.0.1/internal'

      post :create, params: { subscription: subscription_params }

      expect(response).to have_http_status(:unprocessable_content)
      expect(user.push_subscriptions).to be_empty
    end

    it 'rejects malformed encryption keys before storing the subscription' do
      subscription_params[:keys] = { p256dh: 'invalid-key', auth: 'short' }

      post :create, params: { subscription: subscription_params }

      expect(response).to have_http_status(:unprocessable_content)
      expect(user.push_subscriptions).to be_empty
    end

    it 'rejects attempts to take another users endpoint without its keys' do
      create(:push_subscription, endpoint: subscription_params[:endpoint])

      post :create, params: { subscription: subscription_params }

      expect(response).to have_http_status(:unprocessable_content)
    end

    it 'returns a conflict when registration races with another request' do
      allow(RegisterPushSubscription).to receive(:call).and_raise(ActiveRecord::RecordNotUnique)

      post :create, params: { subscription: subscription_params }

      expect(response).to have_http_status(:conflict)
    end

    it 'preserves the users chosen timezone when refreshing access' do
      user.update!(time_zone: 'UTC')

      post :create, params: { subscription: subscription_params.merge(time_zone: 'Europe/Kyiv') }

      expect(user.reload.time_zone).to eq('UTC')
    end
  end

  describe '#reconcile_browser_owner' do
    let(:subscription_params) do
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/subscription',
        keys: {
          p256dh: attributes_for(:push_subscription)[:p256dh],
          auth: attributes_for(:push_subscription)[:auth]
        }
      }
    end

    it 'rejects a mismatched expected user' do
      post :reconcile_browser_owner, params: { expected_user_id: user.id + 1, subscription: subscription_params }

      expect(response).to have_http_status(:conflict)
    end

    it 'returns unauthorized for an inactive session' do
      session = user.user_sessions.sole
      session.update!(expires_at: 1.day.ago)

      post :reconcile_browser_owner, params: { expected_user_id: user.id, subscription: subscription_params }

      expect(response).to have_http_status(:unauthorized)
      expect(session).to be_present
    end

    it 'disables a browser subscription owned by another account' do
      other = create(:user)
      subscription = create(:push_subscription, user: other)
      proof = {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth }
      }

      post :reconcile_browser_owner, params: { expected_user_id: user.id, subscription: proof }

      expect(response).to have_http_status(:no_content)
      expect(subscription.reload).not_to be_enabled
    end
  end

  describe '#update' do
    it 'renames the device' do
      subscription = create(:push_subscription, user: user)

      patch :update, params: { id: subscription.id, push_subscription: { device_name: 'My phone' } }

      expect(subscription.reload.device_name).to eq('My phone')
    end

    it 'returns validation errors for invalid settings' do
      subscription = create(:push_subscription, user: user)

      patch :update, params: { id: subscription.id, push_subscription: { enabled: nil } }

      expect(response).to have_http_status(:unprocessable_content)
    end

    it 'cannot edit another users device' do
      subscription = create(:push_subscription)

      patch :update, params: { id: subscription.id, push_subscription: { enabled: false } }

      expect(response).to have_http_status(:not_found)
      expect(subscription.reload).to be_enabled
    end

    it 'toggles current user subscription' do
      subscription = user.push_subscriptions.create!(
        endpoint: 'https://fcm.googleapis.com/fcm/send/subscription',
        p256dh: attributes_for(:push_subscription)[:p256dh],
        auth: attributes_for(:push_subscription)[:auth],
        enabled: true,
        last_seen_at: Time.current
      )

      patch :update, params: { id: subscription.id, push_subscription: { enabled: false } }

      expect(subscription.reload.enabled).to be(false)
    end
  end

  describe '#destroy' do
    it 'deletes the current user subscription by id and keeps its delivery history' do
      subscription = user.push_subscriptions.create!(
        endpoint: 'https://fcm.googleapis.com/fcm/send/subscription',
        p256dh: attributes_for(:push_subscription)[:p256dh],
        auth: attributes_for(:push_subscription)[:auth],
        enabled: true,
        last_seen_at: Time.current
      )
      delivery = subscription.push_notification_deliveries.create!(
        user: user, notification_type: 'test', status: 'sent', title: 'Test', body: 'Test push', url: '/terms',
        sent_at: Time.current
      )

      delete :destroy, params: { id: subscription.id }

      expect(user.push_subscriptions.where(id: subscription.id)).not_to exist
      expect(delivery.reload.push_subscription_id).to be_nil
    end

    it 'deletes current user subscription by endpoint' do
      subscription = user.push_subscriptions.create!(
        endpoint: 'https://fcm.googleapis.com/fcm/send/subscription',
        p256dh: attributes_for(:push_subscription)[:p256dh],
        auth: attributes_for(:push_subscription)[:auth],
        enabled: true,
        last_seen_at: Time.current
      )

      delete :destroy, params: { subscription: { endpoint: subscription.endpoint } }

      expect(user.push_subscriptions.where(id: subscription.id)).not_to exist
    end
  end

  describe '#test' do
    it 'returns an error when there are no active subscriptions' do
      post :test

      expect(response).to have_http_status(:unprocessable_content)
    end

    it 'returns a gateway error when delivery fails' do
      subscription = create(:push_subscription, user: user)
      sender = instance_double(PushNotificationSender)
      allow(PushNotificationSender).to receive(:new).and_return(sender)
      allow(sender).to receive(:call).and_raise(PushNotificationSender::DeliveryError, 'timeout')

      post :test, params: { id: subscription.id }

      expect(response).to have_http_status(:bad_gateway)
      expect(json_response[:errors]).to eq(['timeout'])
    end

    it 'supports selecting the browser by endpoint and sending a term' do
      subscription = create(:push_subscription, user: user)
      source = Source.create!(user: user, title: 'Words')
      term = source.terms.create!(phrase: 'hello')
      sender = instance_double(PushNotificationSender)
      allow(PushNotificationSender).to receive(:new).with(subscription).and_return(sender)
      allow(sender).to receive(:call)

      post :test, params: { endpoint: subscription.endpoint }

      expect(sender).to have_received(:call).with(**TermNotificationPayload.for(term))
    end

    it 'defaults to the current users latest enabled subscription' do
      subscription = create(:push_subscription, user: user, updated_at: 2.hours.ago)
      create(:push_subscription, user: user, updated_at: 1.hour.ago)
      subscription.push_notification_deliveries.create!(
        user: user, title: 'Test', body: 'test', url: '/terms', notification_type: 'test',
        status: 'failed', sent_at: 1.minute.ago
      )
      sender = instance_double(PushNotificationSender)
      allow(PushNotificationSender).to receive(:new).with(subscription).and_return(sender)
      allow(sender).to receive(:call)

      post :test

      expect(response).to have_http_status(:ok)
    end

    it 'sends a test notification to current user subscription' do
      subscription = user.push_subscriptions.create!(
        endpoint: 'https://fcm.googleapis.com/fcm/send/subscription',
        p256dh: attributes_for(:push_subscription)[:p256dh],
        auth: attributes_for(:push_subscription)[:auth],
        enabled: true,
        last_seen_at: Time.current
      )
      sender = instance_double(PushNotificationSender)

      allow(PushNotificationSender).to receive(:new).with(subscription).and_return(sender)
      allow(sender).to receive(:call)

      post :test, params: { push_subscription: { id: subscription.id } }

      expect(response).to have_http_status(:ok)
      expect(sender).to have_received(:call).with(
        title: 'Infumable English',
        body: 'Push notifications are ready',
        url: '/terms',
        tag: 'push-test'
      )
    end
  end
end
