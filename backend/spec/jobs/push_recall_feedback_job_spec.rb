# frozen_string_literal: true

RSpec.describe PushRecallFeedbackJob do
  include ActiveJob::TestHelper
  include ActiveSupport::Testing::TimeHelpers

  let(:subscription) { create(:push_subscription) }
  let(:source) { subscription.user.sources.create!(title: 'Vocabulary') }
  let(:term) { source.terms.create!(phrase: 'bank', meaning: 'берег') }
  let(:snapshot) { RecallSnapshot.issue(source: source, term: term, channel: 'push') }
  let(:review) do
    ScheduledTermPush.create!(
      user: subscription.user, term: term, slot_at: Time.current, snapshot: snapshot,
      presentation_id: RecallSnapshot.read(snapshot).presentation_id
    )
  end

  around do |example|
    original_adapter = ActiveJob::Base.queue_adapter
    ActiveJob::Base.queue_adapter = :test
    example.run
  ensure
    ActiveJob::Base.queue_adapter = original_adapter
  end

  before do
    allow(WebPushConfig).to receive(:vapid).and_return({ public_key: 'public', private_key: 'private' })
    allow(WebPush).to receive(:payload_send)
  end

  it 'sends the translation to the answering browser as read-only feedback', :aggregate_failures do
    described_class.perform_now(review.id, subscription.id, subscription.review_revision)

    expect(WebPush).to have_received(:payload_send).once do |**args|
      expect(args[:endpoint]).to eq(subscription.endpoint)
      payload = JSON.parse(args[:message])
      expect(payload).to include('body' => 'bank - берег', 'url' => "/terms?term_id=#{term.id}")
      expect(payload).not_to have_key('actions')
    end
    expect(term.reload.last_notified_at).to be_nil
  end

  it 'skips feedback when the browser has signed out or the content changed' do
    review
    subscription.update!(enabled: false)
    described_class.perform_now(review.id, subscription.id, 0)
    term.update!(meaning: 'банк')
    described_class.perform_now(review.id, subscription.id, subscription.review_revision)

    expect(WebPush).not_to have_received(:payload_send)
  end

  it 'skips feedback when the subscription or card was deleted' do
    review
    subscription.destroy!
    described_class.perform_now(review.id, subscription.id, subscription.review_revision)
    term.destroy!
    described_class.perform_now(review.id, subscription.id, subscription.review_revision)

    expect(WebPush).not_to have_received(:payload_send)
  end

  it 'skips feedback when the source is deleted just after the card is read', :aggregate_failures do
    loaded_review = ScheduledTermPush.find(review.id)
    allow(ScheduledTermPush).to receive(:find_by).with(id: review.id).and_return(loaded_review)
    allow(loaded_review).to receive(:term).and_wrap_original do |lookup|
      lookup.call.tap { source.destroy! }
    end

    described_class.perform_now(*feedback_args)

    expect(Source.exists?(source.id)).to be(false)
    expect(WebPush).not_to have_received(:payload_send)
    expect(enqueued_jobs).to be_empty
  end

  it 'saves the failed delivery and retries on the same device without grading again', :aggregate_failures do
    other_device = create(:push_subscription, user: subscription.user)
    failed_first_attempt = false
    allow(WebPush).to receive(:payload_send) do
      next if failed_first_attempt

      failed_first_attempt = true
      raise Net::ReadTimeout, 'timeout'
    end

    freeze_time do
      term.update!(learnt_at: 1.day.ago, learning_score: 3, success_count: 4)
      RecordRecall.new(
        user: subscription.user, source: source, term_id: term.id, snapshot: review.snapshot,
        action_id: nil, answer: 'forgot'
      ).call
      recalled_at = term.reload.last_reviewed_at

      described_class.perform_now(*feedback_args)

      expect(subscription.push_notification_deliveries.sole).to have_attributes(status: 'failed', term_id: term.id)
      expect(subscription.reload).to have_attributes(
        last_delivery_status: 'failed', failure_count: 1, last_failed_delivery_at: Time.current
      )
      expect(described_class).to have_been_enqueued.with(*feedback_args).at(1.minute.from_now)

      travel 1.minute
      perform_enqueued_jobs(at: Time.current)

      expect(subscription.push_notification_deliveries.order(:id).pluck(:status)).to eq(%w[failed sent])
      expect(subscription.reload).to have_attributes(
        last_delivery_status: 'sent', failure_count: 0, last_delivery_error: nil
      )
      expect(WebPush).to have_received(:payload_send).with(hash_including(endpoint: subscription.endpoint)).twice
      expect(other_device.push_notification_deliveries).to be_empty
      expect(term.reload).to have_attributes(learning_score: 2, success_count: 4, last_reviewed_at: recalled_at)
      expect(source.learning_actions.count).to eq(1)
    end
  end

  it 'reports an error after four failed attempts and retains the complete history', :aggregate_failures do
    allow(WebPush).to receive(:payload_send).and_raise(Net::ReadTimeout, 'timeout')
    stopped = []
    subscriber = ->(event) { stopped << event.payload[:error] }

    freeze_time do
      described_class.perform_now(*feedback_args)
      2.times do
        travel 1.minute
        perform_enqueued_jobs(at: Time.current)
      end

      travel 1.minute
      ActiveSupport::Notifications.subscribed(subscriber, 'retry_stopped.active_job') do
        expect { perform_enqueued_jobs(at: Time.current) }.to raise_error(PushNotificationSender::DeliveryError)
      end
    end

    expect(stopped).to contain_exactly(an_instance_of(PushNotificationSender::DeliveryError))
    expect(WebPush).to have_received(:payload_send).exactly(4).times
    expect(subscription.push_notification_deliveries.pluck(:status)).to eq(['failed'] * 4)
    expect(subscription.reload).to have_attributes(last_delivery_status: 'failed', failure_count: 4)
    expect(enqueued_jobs).to be_empty
  end

  it 'skips the retry once the answering device has signed out' do
    allow(WebPush).to receive(:payload_send).and_raise(Net::ReadTimeout)

    freeze_time do
      described_class.perform_now(*feedback_args)
      subscription.update!(enabled: false)
      travel 1.minute
      perform_enqueued_jobs(at: Time.current)
    end

    expect(WebPush).to have_received(:payload_send).once
    expect(subscription.push_notification_deliveries.pluck(:status)).to eq(['failed'])
    expect(enqueued_jobs).to be_empty
  end

  def feedback_args
    [review.id, subscription.id, subscription.review_revision]
  end
end
