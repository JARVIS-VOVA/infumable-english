# frozen_string_literal: true

RSpec.describe MinuteTermPushJob, type: :job do
  include ActiveJob::TestHelper
  include ActiveSupport::Testing::TimeHelpers

  it 'only queues one delivery job per eligible user, even when several devices are active', :aggregate_failures do
    eligible = account_for_push
    create(:push_subscription, user: eligible)
    account_for_push(notifications_enabled: false)
    account_for_push(notification_allowed_start_hour: 9, notification_allowed_end_hour: 11)
    account_for_push(subscribed: false)
    account_for_push(with_terms: false)
    allow(WebPush).to receive(:payload_send)

    travel_to(Time.utc(2026, 6, 15, 12, 15)) do
      slot_at = Time.current.beginning_of_minute.to_i
      expect { described_class.perform_now }.to have_enqueued_job(UserTermPushJob).with(eligible.id, slot_at).once
      expect(enqueued_jobs.count { |job| job.fetch(:job) == UserTermPushJob }).to eq(1)
      expect(WebPush).not_to have_received(:payload_send)
    end
  end

  it 'supports targeting only one user' do
    account_for_push
    target = account_for_push
    slot_at = Time.current.utc.beginning_of_minute.to_i

    expect { described_class.perform_now(target.id) }.to have_enqueued_job(UserTermPushJob).with(target.id, slot_at)
    expect(enqueued_jobs.count { |job| job.fetch(:job) == UserTermPushJob }).to eq(1)
  end

  it 'enqueues only when the account interval has elapsed since the intended slot' do
    account = account_for_push(notification_interval_minutes: 20)

    travel_to(Time.utc(2026, 6, 15, 12, 5)) do
      account.push_notification_deliveries.create!(
        notification_type: 'term_review', status: 'failed', title: 'Test', body: 'King', url: '/terms',
        sent_at: 1.minute.ago, metadata: { slot_at: 19.minutes.ago.beginning_of_minute.to_i }
      )

      expect { described_class.perform_now }.not_to have_enqueued_job(UserTermPushJob)

      travel 1.minute
      expect { described_class.perform_now }.to have_enqueued_job(UserTermPushJob)
        .with(account.id, Time.current.beginning_of_minute.to_i)
    end
  end

  it 'does not enqueue a delayed run for a previous slot' do
    account_for_push
    job = described_class.new
    job.scheduled_at = 1.minute.ago

    expect { job.perform_now }.not_to have_enqueued_job(UserTermPushJob)
  end

  it 'uses the original Solid Queue recurring slot even when the job was enqueued later', :aggregate_failures do
    account = account_for_push
    job = described_class.new(account.id)

    freeze_time do
      queued = SolidQueue::Job.create!(class_name: described_class.name, queue_name: 'default', scheduled_at: Time.current)
      SolidQueue::RecurringExecution.create!(job: queued, task_key: 'minute_term_push', run_at: 1.minute.ago)
      job.provider_job_id = queued.id
      job.scheduled_at = queued.scheduled_at
      allow(described_class).to receive(:queue_adapter_name).and_return('solid_queue')

      expect { job.perform_now }.not_to have_enqueued_job(UserTermPushJob)
      expect(queued.reload.scheduled_at).to eq(Time.current)
    end
  end

  def account_for_push(subscribed: true, with_terms: true, **settings)
    defaults = { notification_allowed_start_hour: 0, notification_allowed_end_hour: 0 }
    account = create(:user, **defaults.merge(settings))
    source = account.sources.create!(title: 'Vocabulary')
    source.terms.create!(phrase: 'King') if with_terms
    create(:push_subscription, user: account) if subscribed
    account
  end
end
