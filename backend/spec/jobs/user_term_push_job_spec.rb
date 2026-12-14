# frozen_string_literal: true

RSpec.describe UserTermPushJob, type: :job do
  include ActiveJob::TestHelper
  include ActiveSupport::Testing::TimeHelpers

  let(:user) { create(:user, notification_allowed_start_hour: 0, notification_allowed_end_hour: 0) }
  let(:source) { user.sources.create!(title: 'Vocabulary') }
  let!(:term) { source.terms.create!(phrase: 'King', meaning: 'Monarch') }
  let!(:device) { create(:push_subscription, user: user) }

  before do
    allow(WebPushConfig).to receive(:vapid).and_return({ public_key: 'public', private_key: 'private' })
    allow(WebPush).to receive(:payload_send)
    allow(TermPushCadence).to receive(:daily_focus_sent_today?).and_return(true)
  end

  it 'sends the same selected word to active devices and logs a failure without retrying', :aggregate_failures do
    failing = create(:push_subscription, user: user)
    create(:push_subscription, user: user, enabled: false)
    allow(WebPush).to receive(:payload_send).with(hash_including(endpoint: failing.endpoint)).and_raise(Net::ReadTimeout)

    expect { perform_delivery }.not_to have_enqueued_job
    sent = device.push_notification_deliveries.sole
    failed = failing.push_notification_deliveries.sole
    expect(sent).to have_attributes(status: 'sent', notifiable: term, notification_type: 'term_review')
    expect(failed).to have_attributes(status: 'failed', notifiable: term, notification_type: 'term_review')
    expect(sent.metadata.fetch('presentation_id')).to eq(failed.metadata.fetch('presentation_id'))
  end

  it 'only records a failed attempt until a future scheduled run', :aggregate_failures do
    allow(WebPush).to receive(:payload_send).and_raise(Net::ReadTimeout)
    freeze_time do
      2.times { perform_delivery }
      expect(device.push_notification_deliveries.pluck(:status)).to eq(['failed'])

      travel 1.hour
      perform_delivery
      expect(device.push_notification_deliveries.pluck(:status)).to eq(%w[failed failed])
    end
  end

  it 'keeps earlier deliveries and reads current devices before sending', :aggregate_failures do
    removed = create(:push_subscription, user: user)
    rotated = create(:push_subscription, user: user)
    allow(PushNotificationSender).to receive(:new).and_wrap_original do |build, subscription|
      if subscription.id == device.id
        removed.destroy!
        rotated.update!(enabled: false)
        rotated.update!(enabled: true)
      end

      build.call(subscription)
    end

    perform_delivery

    expect(device.push_notification_deliveries.sole.status).to eq('sent')
    expect(rotated.push_notification_deliveries.sole.status).to eq('sent')
    expect(WebPush).to have_received(:payload_send).twice
  end

  it 'applies the account interval and honors the notification toggle', :aggregate_failures do
    user.update!(notification_interval_minutes: 120)

    freeze_time do
      perform_delivery
      travel 1.hour
      expect { perform_delivery }.not_to change(PushNotificationDelivery, :count)

      user.update!(notifications_enabled: false)
      travel 1.hour
      expect { perform_delivery }.not_to change(PushNotificationDelivery, :count)

      user.update!(notifications_enabled: true)
      expect { perform_delivery }.to change(PushNotificationDelivery, :count).by(1)
    end
  end

  it 'uses the intended slot for spacing even if a send crosses into the next minute', :aggregate_failures do
    started_at = Time.utc(2026, 6, 15, 12, 59, 59)
    allow(WebPush).to receive(:payload_send) { travel 2.seconds if Time.current == started_at }

    travel_to(started_at) do
      perform_delivery
      previous = device.push_notification_deliveries.sole
      expect(previous.sent_at).to eq(started_at + 2.seconds)
      expect(previous.metadata.fetch('slot_at')).to eq(started_at.beginning_of_minute.to_i)

      travel_to(started_at.beginning_of_minute + 60.minutes)

      expect { perform_delivery }.to change(PushNotificationDelivery, :count).by(1)
      expect { perform_delivery }.not_to change(PushNotificationDelivery, :count)
    end
  end

  it 'rejects a queued job from an expired slot before sending to another account', :aggregate_failures do
    other_user = create(:user, notification_allowed_start_hour: 0, notification_allowed_end_hour: 0)
    other_source = other_user.sources.create!(title: 'Second dictionary')
    other_source.terms.create!(phrase: 'Queen')
    other_device = create(:push_subscription, user: other_user)
    started_at = Time.utc(2026, 6, 15, 12, 59, 59)
    allow(WebPush).to receive(:payload_send) { travel 2.seconds if Time.current == started_at }

    travel_to(started_at) do
      perform_delivery
      expect(device.push_notification_deliveries.count).to eq(1)
      expect(other_device.push_notification_deliveries).to be_empty

      described_class.perform_now(other_user.id, started_at.beginning_of_minute.to_i)
      expect(other_device.push_notification_deliveries).to be_empty

      perform_delivery(other_user.id)
      expect(other_device.push_notification_deliveries.count).to eq(1)
    end
  end

  it 'prioritizes the ten highest-priority words and rotates through them', :aggregate_failures do
    term.update!(priority: 1)
    preferred = source.terms.create!(phrase: 'Queen', priority: 9)
    second = source.terms.create!(phrase: 'Ship', priority: 8)

    freeze_time do
      perform_delivery
      expect(device.push_notification_deliveries.sole.notifiable).to eq(preferred)
      travel 1.hour
      perform_delivery
      expect(device.push_notification_deliveries.order(:id).last.notifiable).to eq(second)
      travel 1.hour
      perform_delivery
      expect(device.push_notification_deliveries.order(:id).last.notifiable).to eq(term)
      travel 1.hour
      perform_delivery
      expect(device.push_notification_deliveries.order(:id).last.notifiable).to eq(preferred)
    end
  end

  it 'uses the newest added word when notification candidates have equal priority' do
    term.update!(learnt_at: Time.current)
    source.terms.create!(phrase: 'Oldest', priority: 7, created_at: 2.days.ago)
    newest = source.terms.create!(phrase: 'Newest', priority: 7, created_at: 1.day.ago)

    perform_delivery

    expect(device.push_notification_deliveries.sole.notifiable).to eq(newest)
  end

  it 'replaces a learned word in the notification working set with the next priority word' do
    term.update!(learnt_at: Time.current)
    terms = 11.times.map { |index| source.terms.create!(phrase: "Word #{index}", priority: 11 - index) }

    freeze_time do
      10.times do |index|
        perform_delivery
        expect(device.push_notification_deliveries.order(:id).last.notifiable).to eq(terms[index])
        travel 1.hour
      end

      terms.first.update!(learnt_at: Time.current)
      perform_delivery
      expect(device.push_notification_deliveries.order(:id).last.notifiable).to eq(terms.last)
    end
  end

  it 'starts a new notification cycle with the highest-priority word after ten sends' do
    term.update!(learnt_at: Time.current)
    terms = 10.times.map { |index| source.terms.create!(phrase: "Word #{index}", priority: 10 - index) }

    freeze_time do
      terms.each do |expected|
        perform_delivery
        expect(device.push_notification_deliveries.order(:id).last.notifiable).to eq(expected)
        travel 1.hour
      end

      perform_delivery
      expect(device.push_notification_deliveries.order(:id).last.notifiable).to eq(terms.first)
    end
  end

  it 'ignores old runs and takes only unlearnt words' do
    past_slot = 1.hour.ago.utc.beginning_of_minute.to_i
    expect { described_class.perform_now(user.id, past_slot) }.not_to change(PushNotificationDelivery, :count)
    term.update!(learnt_at: Time.current)
    expect { perform_delivery }.not_to change(PushNotificationDelivery, :count)
  end

  describe 'daily focus' do
    before { allow(TermPushCadence).to receive(:daily_focus_sent_today?).and_call_original }

    it 'sends daily_focus as the first notification of the day and term_review after the interval', :aggregate_failures do
      travel_to(Time.utc(2026, 7, 22, 12)) do
        perform_delivery
        first = device.push_notification_deliveries.sole
        expect(first).to have_attributes(
          status: 'sent',
          notification_type: 'daily_focus',
          title: 'Your next 10 words',
          body: 'Tap to preview the next 10 words in your queue.',
          url: '/terms?scope=upcoming'
        )

        travel 1.hour
        perform_delivery
        second = device.push_notification_deliveries.order(:id).last
        expect(second).to have_attributes(status: 'sent', notification_type: 'term_review', notifiable: term)
      end
    end
  end

  def perform_delivery(user_id = user.id)
    described_class.perform_now(user_id, Time.current.utc.beginning_of_minute.to_i)
  end
end
