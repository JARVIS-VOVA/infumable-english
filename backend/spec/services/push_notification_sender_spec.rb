# frozen_string_literal: true

RSpec.describe PushNotificationSender do
  let(:subscription) { create(:push_subscription, last_seen_at: 2.days.ago) }
  let(:source) { Source.create!(user: subscription.user, title: 'Words') }
  let(:term) { source.terms.create!(phrase: 'hello', meaning: 'привіт') }
  let(:payload) { TermNotificationPayload.for(term) }
  let(:sender) { described_class.new(subscription) }

  before do
    allow(WebPushConfig).to receive(:vapid).and_return({ public_key: 'public', private_key: 'private' })
    allow(WebPush).to receive(:payload_send)
  end

  it 'records successful delivery without pretending the browser has been seen', :aggregate_failures do
    last_seen_at = subscription.last_seen_at
    expect(sender.call(**payload)).to be(true)

    expect(subscription.reload).to have_attributes(last_delivery_status: 'sent', failure_count: 0,
                                                   last_seen_at: last_seen_at)
    expect(subscription.push_notification_deliveries.last).to have_attributes(status: 'sent', term_id: term.id)
    expect(WebPush).to have_received(:payload_send).with(hash_including(open_timeout: 5, read_timeout: 10, ttl: 3600))
  end

  it 'sends review actions and a public locator in an actionable notification', :aggregate_failures do
    snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'push')
    sender.call(**TermNotificationPayload.for(term, snapshot: snapshot, subscription: subscription))

    expect(WebPush).to have_received(:payload_send) do |**args|
      message = JSON.parse(args[:message])
      presentation_id = RecallSnapshot.read(snapshot).presentation_id
      expect(message).to include('term_id' => term.id, 'url' => "/terms?term_id=#{term.id}&push_review=#{presentation_id}")
      expect(message['actions'].pluck('action')).to eq(%w[remember forgot])
      expect(args[:message]).not_to include(snapshot, subscription.auth, subscription.endpoint)
    end
  end

  it 'sends and records a nonempty prompt for a legacy card with only a definition', :aggregate_failures do
    term.update!(phrase: nil)
    snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'push')

    expect(sender.call(**TermNotificationPayload.for(term, snapshot: snapshot, subscription: subscription))).to be(true)
    expect(WebPush).to have_received(:payload_send) do |**args|
      expect(JSON.parse(args[:message])).to include('body' => term.meaning)
    end
    expect(subscription.push_notification_deliveries.last).to have_attributes(status: 'sent', body: term.meaning)
  end

  [Net::ReadTimeout, Net::OpenTimeout, SocketError, OpenSSL::SSL::SSLError, Errno::ECONNRESET].each do |error_class|
    it "records #{error_class} and raises a recoverable delivery error" do
      allow(WebPush).to receive(:payload_send).and_raise(error_class, 'network failed')

      expect { sender.call(**payload) }.to raise_error(described_class::DeliveryError, /network failed/)
      expect(subscription.reload).to have_attributes(last_delivery_status: 'failed', failure_count: 1, enabled: true)
      expect(subscription.push_notification_deliveries.last).to have_attributes(status: 'failed', response_code: nil)
    end
  end

  [404, 410, 429, 503].each do |code|
    it "keeps the device and records HTTP #{code}" do
      response = instance_double(Net::HTTPResponse, code: code.to_s, body: 'push failed')
      allow(WebPush).to receive(:payload_send).and_raise(WebPush::ResponseError.new(response, 'fcm.googleapis.com'))

      expect { sender.call(**payload) }.to raise_error(described_class::DeliveryError)
      expect(subscription.reload).to be_enabled
      expect(subscription.push_notification_deliveries.last).to have_attributes(status: 'failed', response_code: code.to_s)
    end
  end

  it 'blocks unsafe legacy endpoints before any network request' do
    subscription.update_column(:endpoint, 'https://127.0.0.1/private')

    expect { sender.call(**payload) }.to raise_error(described_class::DeliveryError, /Endpoint/)
    expect(WebPush).not_to have_received(:payload_send)
    expect(subscription.push_notification_deliveries.last.status).to eq('failed')
  end

  it 'clears failure state after a successful retry' do
    subscription.record_delivery_failure!(error_message: 'timeout')
    sender.call(**payload)

    expect(subscription.reload).to have_attributes(last_delivery_status: 'sent', last_delivery_error: nil, failure_count: 0)
    expect(subscription).to be_healthy
  end

  it 'does not send a queued notification after the browser has signed out' do
    payload
    subscription.user.push_subscriptions.where(id: subscription.id).update_all(enabled: false)

    sender.call(**payload)

    expect(WebPush).not_to have_received(:payload_send)
    expect(subscription.push_notification_deliveries).to be_empty
  end

  it 'does not send the previous accounts queued word after a browser transfer' do
    old_payload = payload
    next_user = create(:user)
    RegisterPushSubscription.call(
      user: next_user, user_agent: 'New browser',
      attributes: { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }
    )

    sender.call(**old_payload)

    expect(WebPush).not_to have_received(:payload_send)
    expect(next_user.push_notification_deliveries).to be_empty
  end

  it 'records an actual encryption failure from malformed legacy keys' do
    subscription.update_column(:p256dh, 'invalid*base64')
    allow(WebPush).to receive(:payload_send).and_call_original

    expect { sender.call(**payload) }.to raise_error(described_class::DeliveryError, /base64/)
    expect(subscription.reload.last_delivery_status).to eq('failed')
    expect(subscription.push_notification_deliveries.last.status).to eq('failed')
  end

  it 'records an actual OpenSSL failure from a malformed legacy curve point' do
    subscription.update_column(:p256dh, Base64.urlsafe_encode64("\x04".b + "\xff".b * 64))
    allow(WebPush).to receive(:payload_send).and_call_original

    expect { sender.call(**payload) }.to raise_error(described_class::DeliveryError)
    expect(subscription.reload.last_delivery_status).to eq('failed')
  end

  it 'turns an oversized custom payload into a recoverable delivery failure' do
    allow(WebPush).to receive(:payload_send).and_call_original

    expect do
      sender.call(title: 'Title', body: 'a' * 5000, url: '/terms')
    end.to raise_error(described_class::DeliveryError, /payload is too big/)
    expect(subscription.push_notification_deliveries.last.status).to eq('failed')
  end
end
