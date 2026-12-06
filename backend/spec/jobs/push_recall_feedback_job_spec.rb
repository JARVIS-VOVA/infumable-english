# frozen_string_literal: true

RSpec.describe PushRecallFeedbackJob do
  include ActiveJob::TestHelper

  let(:subscription) { create(:push_subscription) }
  let(:source) { subscription.user.sources.create!(title: 'Vocabulary') }
  let(:term) { source.terms.create!(phrase: 'bank', meaning: 'берег') }
  let!(:delivery) do
    snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'push')
    subscription.push_notification_deliveries.create!(
      user: subscription.user, notifiable: term, status: 'sent', notification_type: 'term_review',
      title: 'Vocabulary', body: term.phrase, url: '/terms', sent_at: Time.current,
      metadata: { snapshot: snapshot }
    )
  end

  before do
    allow(WebPushConfig).to receive(:vapid).and_return({ public_key: 'public', private_key: 'private' })
    allow(WebPush).to receive(:payload_send)
  end

  it 'sends read-only feedback to the answering browser', :aggregate_failures do
    described_class.perform_now(delivery.id)

    expect(WebPush).to have_received(:payload_send).once do |**args|
      expect(args[:endpoint]).to eq(subscription.endpoint)
      payload = JSON.parse(args[:message])
      expect(payload).to include('body' => 'Bank - берег', 'url' => "/terms?term_id=#{term.id}")
      expect(payload).not_to have_key('actions')
    end
  end

  it 'skips feedback for a disabled subscription' do
    subscription.update!(enabled: false)
    described_class.perform_now(delivery.id)

    expect(WebPush).not_to have_received(:payload_send)
  end

  it 'uses the current definition when a card was edited before feedback' do
    term.update!(meaning: 'банк')
    described_class.perform_now(delivery.id)

    expect(WebPush).to have_received(:payload_send).once do |**args|
      expect(JSON.parse(args[:message])).to include('body' => 'Bank - банк')
    end
  end

  it 'skips feedback after deleting the card' do
    term.destroy!
    described_class.perform_now(delivery.id)

    expect(WebPush).not_to have_received(:payload_send)
  end

  it 'skips queued feedback when the device subscription was deleted', :aggregate_failures do
    subscription.destroy!

    expect(delivery.reload.push_subscription_id).to be_nil
    expect { described_class.perform_now(delivery.id) }.not_to raise_error
    expect(WebPush).not_to have_received(:payload_send)
  end

  it 'skips queued feedback after sign-out and re-enable' do
    keys = { p256dh: subscription.p256dh, auth: subscription.auth }
    PushSubscription.disable_for_sign_out(user_id: subscription.user_id, endpoint: subscription.endpoint, keys: keys)
    subscription.reload.update!(enabled: true)

    described_class.perform_now(delivery.id)

    expect(WebPush).not_to have_received(:payload_send)
  end

  it 'records one failure without retrying or changing learning progress', :aggregate_failures do
    allow(WebPush).to receive(:payload_send).and_raise(Net::ReadTimeout)
    expect do
      expect { described_class.perform_now(delivery.id) }.not_to have_enqueued_job
    end.not_to change { term.reload.attributes }

    expect(subscription.push_notification_deliveries.last).to have_attributes(
      notification_type: 'recall_feedback', status: 'failed', notifiable: term
    )
    expect(WebPush).to have_received(:payload_send).once
  end
end
