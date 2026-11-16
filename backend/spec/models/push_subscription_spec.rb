# frozen_string_literal: true

require 'rails_helper'

RSpec.describe PushSubscription, type: :model do
  describe 'validations' do
    let(:user) { create(:user) }

    it 'is valid with endpoint and push keys' do
      subscription = described_class.new(
        user: user,
        endpoint: 'https://fcm.googleapis.com/fcm/send/subscription',
        p256dh: attributes_for(:push_subscription)[:p256dh],
        auth: attributes_for(:push_subscription)[:auth],
        enabled: true,
        last_seen_at: Time.current
      )

      expect(subscription).to be_valid
    end

    it 'requires endpoint' do
      subscription = described_class.new(user: user, p256dh: attributes_for(:push_subscription)[:p256dh], auth: attributes_for(:push_subscription)[:auth], last_seen_at: Time.current)

      expect(subscription).not_to be_valid
      expect(subscription.errors[:endpoint]).to include("can't be blank")
    end

    it 'rejects invalid public keys and auth secrets on registration' do
      subscription = build(:push_subscription, p256dh: 'invalid-key', auth: 'invalid-secret')

      expect(subscription).not_to be_valid
      expect(subscription.errors.attribute_names).to include(:p256dh, :auth)
    end

    it 'validates key changes on existing subscriptions' do
      subscription = create(:push_subscription)

      expect(subscription.update(auth: Base64.urlsafe_encode64('short'))).to be(false)
      expect(subscription.errors.attribute_names).to include(:auth)
    end

    it 'requires both keys' do
      subscription = build(:push_subscription, p256dh: nil, auth: nil)

      expect(subscription).not_to be_valid
      expect(subscription.errors.attribute_names).to include(:p256dh, :auth)
    end
  end

  describe '#device_name' do
    {
      'Edg/100 Windows' => 'Edge on Windows',
      'CriOS/100 iPhone' => 'Chrome on iPhone',
      'FxiOS/100 iPad' => 'Firefox on iPad',
      'Firefox/100 Linux' => 'Firefox on Linux',
      'Chrome/100 Android' => 'Chrome on Android',
      'Version/17 Safari/100 Macintosh' => 'Safari on macOS',
      'Safari/100' => 'Safari',
      '' => 'Unknown device'
    }.each do |agent, name|
      it "identifies #{name}" do
        expect(described_class.new(user_agent: agent).device_name).to eq(name)
      end
    end

    it 'uses a custom device name when present' do
      expect(described_class.new(device_name: 'My laptop').device_name).to eq('My laptop')
    end

    it 'returns browser and platform from user agent' do
      subscription = described_class.new(
        user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
      )

      expect(subscription.device_name).to eq('Chrome on macOS')
    end
  end
end
