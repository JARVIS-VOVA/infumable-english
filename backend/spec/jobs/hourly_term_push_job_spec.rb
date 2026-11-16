# frozen_string_literal: true

require 'rails_helper'

RSpec.describe HourlyTermPushJob, type: :job do
  include ActiveSupport::Testing::TimeHelpers

  describe '#perform' do
    let(:user) { create(:user, notification_allowed_start_hour: 0, notification_allowed_end_hour: 0) }
    let(:source) { Source.create!(user: user, title: 'Words') }
    let(:term) { Term.create!(user: user, source: source, phrase: 'hello') }

    it 'continues sending after a network failure on one device' do
      first_subscription = create(:push_subscription, user: user)
      second_subscription = create(:push_subscription, user: user)
      term
      allow(WebPushConfig).to receive(:vapid).and_return({})
      calls = 0
      allow(WebPush).to receive(:payload_send) do
        calls += 1
        raise Net::ReadTimeout, 'timeout' if calls == 1
      end

      described_class.perform_now

      expect(first_subscription.reload.last_delivery_status).to eq('failed')
      expect(second_subscription.reload.last_delivery_status).to eq('sent')
    end

    it 'continues after a real encryption failure on a legacy subscription' do
      broken = create(:push_subscription, user: user)
      broken.update_column(:p256dh, 'invalid*base64')
      healthy = create(:push_subscription, user: user)
      term
      allow(WebPushConfig).to receive(:vapid).and_return({})
      allow(WebPush).to receive(:payload_send).and_wrap_original do |original, **options|
        original.call(**options) if options[:endpoint] == broken.endpoint
      end

      described_class.perform_now(user.id)

      expect(broken.reload.last_delivery_status).to eq('failed')
      expect(healthy.reload.last_delivery_status).to eq('sent')
    end

    it 'skips disabled devices, disabled users and users outside their allowed hours' do
      create(:push_subscription, user: user, enabled: false)
      disabled_user = create(:user, notifications_enabled: false)
      create(:push_subscription, user: disabled_user)
      quiet_user = create(:user, notification_allowed_start_hour: 9, notification_allowed_end_hour: 10)
      create(:push_subscription, user: quiet_user)
      allow(PushNotificationSender).to receive(:new)

      travel_to(Time.utc(2026, 1, 15, 12)) { described_class.perform_now }

      expect(PushNotificationSender).not_to have_received(:new)
    end

    it 'does not send for a user without terms' do
      create(:push_subscription, user: user)
      allow(PushNotificationSender).to receive(:new)

      described_class.perform_now(user.id)

      expect(PushNotificationSender).not_to have_received(:new)
    end

    it 'sends a random term notification to each subscribed device' do
      user = create(:user)
      source = Source.create!(user: user, title: 'Source')
      first_term = Term.create!(user: user, source: source, phrase: 'hello', meaning: 'привіт')
      second_term = Term.create!(user: user, source: source, phrase: 'bye', meaning: 'бувай')
      first_subscription = user.push_subscriptions.create!(
        endpoint: 'https://fcm.googleapis.com/fcm/send/first-subscription',
        p256dh: attributes_for(:push_subscription)[:p256dh],
        auth: attributes_for(:push_subscription)[:auth],
        enabled: true,
        last_seen_at: Time.current
      )
      second_subscription = user.push_subscriptions.create!(
        endpoint: 'https://fcm.googleapis.com/fcm/send/second-subscription',
        p256dh: attributes_for(:push_subscription)[:p256dh],
        auth: attributes_for(:push_subscription)[:auth],
        enabled: true,
        last_seen_at: Time.current
      )
      first_sender = instance_double(PushNotificationSender)
      second_sender = instance_double(PushNotificationSender)
      job = described_class.new

      allow(job).to receive(:random_term_for).with(user).and_return(first_term, second_term)
      allow(PushNotificationSender).to receive(:new).with(first_subscription).and_return(first_sender)
      allow(PushNotificationSender).to receive(:new).with(second_subscription).and_return(second_sender)
      allow(first_sender).to receive(:call)
      allow(second_sender).to receive(:call)

      travel_to(Time.zone.parse('2026-07-22 12:00:00 UTC')) do
        job.perform(user.id)
      end

      expect(first_sender).to have_received(:call).with(**TermNotificationPayload.for(first_term))
      expect(second_sender).to have_received(:call).with(**TermNotificationPayload.for(second_term))
    end
  end

  describe 'term selection' do
    let(:user) { create(:user) }
    let(:source) { Source.create!(user: user, title: 'Words') }
    let(:job) { described_class.new }

    it 'prefers unlearnt terms even when learnt terms have higher priority' do
      unlearnt = Term.create!(user: user, source: source, phrase: 'new', priority: 1)
      Term.create!(user: user, source: source, phrase: 'known', priority: 100, learnt: true)

      expect(job.send(:random_term_for, user)).to eq(unlearnt)
    end

    it 'falls back to learnt terms if all terms are learnt' do
      learnt = Term.create!(user: user, source: source, phrase: 'known', learnt: true)

      expect(job.send(:random_term_for, user)).to eq(learnt)
    end

    it 'weights high-priority terms without allocating an array for each priority point' do
      Term.create!(user: user, source: source, phrase: 'low', priority: 1)
      high = Term.create!(user: user, source: source, phrase: 'high', priority: 2_000_000_000)
      allow(job).to receive(:rand).and_return(0.5)

      expect(job.send(:random_term_for, user)).to eq(high)
    end
  end
end
