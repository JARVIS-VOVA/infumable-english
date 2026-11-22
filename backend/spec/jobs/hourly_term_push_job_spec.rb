# frozen_string_literal: true

require 'rails_helper'

RSpec.describe HourlyTermPushJob, type: :job do
  include ActiveJob::TestHelper
  include ActiveSupport::Testing::TimeHelpers

  describe '#perform' do
    let(:user) { create(:user, notification_allowed_start_hour: 0, notification_allowed_end_hour: 0) }
    let(:source) { Source.create!(user: user, title: 'Words', push_enabled: true) }
    let(:term) { source.terms.create!(phrase: 'hello', meaning: 'привіт') }

    around do |example|
      original_adapter = ActiveJob::Base.queue_adapter
      ActiveJob::Base.queue_adapter = :test
      example.run
    ensure
      ActiveJob::Base.queue_adapter = original_adapter
    end

    before do
      allow(WebPushConfig).to receive(:vapid).and_return({})
      allow(WebPush).to receive(:payload_send)
    end

    it 'sends the same ungraded review to both devices and retries only the failed device', :aggregate_failures do
      first_subscription = create(:push_subscription, user: user)
      second_subscription = create(:push_subscription, user: user)
      term
      source.terms.create!(phrase: 'bye', meaning: 'бувай')
      attempts = []
      fail_first = true
      allow(WebPush).to receive(:payload_send) do |endpoint:, message:, **|
        attempts << [endpoint, JSON.parse(message, symbolize_names: true)]
        next unless endpoint == first_subscription.endpoint && fail_first

        fail_first = false
        raise Net::ReadTimeout, 'timeout'
      end

      start = Time.utc(2026, 7, 22, 12, 59, 25)
      travel_to(start)
      perform_enqueued_jobs(at: Time.current) { described_class.perform_now }
      slot = ScheduledTermPush.where(user: user).sole
      selected_term = slot.term

      expect(first_subscription.reload.last_delivery_status).to eq('failed')
      expect(second_subscription.reload.last_delivery_status).to eq('sent')
      expect(slot.devices.find_by!(push_subscription: first_subscription).sent_at).to be_nil
      expect(slot.devices.find_by!(push_subscription: second_subscription).sent_at).to eq(start)
      expect(selected_term.last_notified_at).to eq(start)
      expect(enqueued_jobs.size).to eq(1)

      travel 2.minutes
      perform_enqueued_jobs(at: Time.current)

      expect(first_subscription.reload.last_delivery_status).to eq('sent')
      expect(first_subscription.push_notification_deliveries.order(:id).pluck(:status)).to eq(%w[failed sent])
      expect(second_subscription.push_notification_deliveries.pluck(:status)).to eq(['sent'])
      expect(attempts.map(&:first)).to contain_exactly(
        first_subscription.endpoint, second_subscription.endpoint, first_subscription.endpoint
      )
      expect(attempts.map(&:last).uniq).to contain_exactly(a_hash_including(
        term_id: selected_term.id, body: selected_term.phrase, tag: "review-#{slot.presentation_id}",
        url: "/terms?term_id=#{selected_term.id}&push_review=#{slot.presentation_id}"
      ))
      expect(ScheduledTermPush.where(user: user).sole).to have_attributes(id: slot.id, slot_at: start.beginning_of_hour)
      expect(selected_term.reload).to have_attributes(
        learning_score: 0, success_count: 0, learnt_at: nil, last_reviewed_at: nil, next_review_at: nil,
        last_notified_at: Time.current
      )
      expect(source.learning_actions).to be_empty
    end

    it 'continues after a real encryption failure on a legacy subscription' do
      broken = create(:push_subscription, user: user)
      broken.update_column(:p256dh, 'invalid*base64')
      healthy = create(:push_subscription, user: user)
      term
      allow(WebPush).to receive(:payload_send).and_wrap_original do |original, **options|
        original.call(**options) if options[:endpoint] == broken.endpoint
      end

      perform_enqueued_jobs(at: Time.current) { described_class.perform_now(user.id) }

      expect(broken.reload.last_delivery_status).to eq('failed')
      expect(healthy.reload.last_delivery_status).to eq('sent')
    end

    it 'skips disabled devices, disabled users and users outside their allowed hours' do
      create(:push_subscription, user: user, enabled: false)
      disabled_user = create(:user, notifications_enabled: false)
      create(:push_subscription, user: disabled_user)
      quiet_user = create(:user, notification_allowed_start_hour: 9, notification_allowed_end_hour: 10)
      create(:push_subscription, user: quiet_user)

      travel_to(Time.utc(2026, 1, 15, 12)) do
        described_class.perform_now
        described_class.perform_now(user.id)
      end

      expect(enqueued_jobs).to be_empty
      expect(ScheduledTermPush).not_to exist
    end

    it 'does not send for a user without terms' do
      create(:push_subscription, user: user)

      described_class.perform_now(user.id)

      expect(enqueued_jobs).to be_empty
      expect(ScheduledTermPush).not_to exist
    end

    it 'spaces selected slots by the account interval and still observes local allowed hours', :aggregate_failures do
      user.update!(notification_interval_hours: 4, notification_time_zone: 'Asia/Tokyo',
                   notification_allowed_start_hour: 21, notification_allowed_end_hour: 2)
      subscription = create(:push_subscription, user: user)
      term
      start = Time.utc(2026, 7, 22, 12)

      [0, 1, 3, 4, 8].each do |hours_since_start|
        travel_to(start + hours_since_start.hours)
        perform_enqueued_jobs { described_class.perform_now }
      end

      expect(ScheduledTermPush.where(user: user).order(:slot_at).pluck(:slot_at)).to eq([start, start + 4.hours])
      expect(subscription.push_notification_deliveries.pluck(:status)).to eq(%w[sent sent])
    end

    it 'samples each eligible source once and keeps one account interval across source changes', :aggregate_failures do
      user.update!(notification_interval_hours: 4)
      subscription = create(:push_subscription, user: user)
      term
      larger_source = user.sources.create!(title: 'More words', push_enabled: true)
      %w[bye later morning].each { |phrase| larger_source.terms.create!(phrase: phrase) }
      user.sources.create!(title: 'Empty dictionary', push_enabled: true)
      additional_source = user.sources.create!(title: 'Disabled dictionary', push_enabled: false)
      additional_source.terms.create!(phrase: 'thanks')

      job = described_class.new
      draws = []
      capture_draw = ->(event) { draws << [event.self.dup, event.return_value] if event.method_id == :sample }
      trace = TracePoint.new(:return, :c_return, &capture_draw)
      allow(job).to receive(:random_source_for).and_wrap_original do |choose_source, account|
        trace.enable(target_thread: Thread.current) { choose_source.call(account) }
      end

      start = Time.utc(2026, 7, 22, 12)
      travel_to(start)
      2.times { perform_enqueued_jobs { job.perform_now } }
      first_source_id = draws.sole.last

      travel 1.hour
      additional_source.update!(push_enabled: true)
      perform_enqueued_jobs { job.perform_now }

      travel 1.hour
      user.sources.find(first_source_id).update!(push_enabled: false)
      [2, 3, 4, 5, 7].each do |hours_since_start|
        travel_to(start + hours_since_start.hours)
        perform_enqueued_jobs { job.perform_now }
      end

      source_ids = [source.id, larger_source.id]
      next_source_ids = (source_ids - [first_source_id]) + [additional_source.id]
      second_source_id = draws.last.last
      expect(draws.map(&:first)).to match([match_array(source_ids), match_array(next_source_ids)])
      slots = ScheduledTermPush.where(user: user).includes(:term).order(:slot_at)
      expect(slots.map { |slot| [slot.slot_at, slot.term.source_id] }).to eq(
        [[start, first_source_id], [start + 4.hours, second_source_id]]
      )
      expect(subscription.push_notification_deliveries.order(:id).pluck(:term_id, :status)).to eq(
        slots.map { |slot| [slot.term_id, 'sent'] }
      )
      expect(WebPush).to have_received(:payload_send).twice
    end

    it 'uses the saved interval against the last selection after the interval changes', :aggregate_failures do
      user.update!(notification_interval_hours: 4)
      create(:push_subscription, user: user)
      term
      start = Time.utc(2026, 7, 22, 12)
      travel_to(start)
      perform_enqueued_jobs { described_class.perform_now(user.id) }

      user.update!(notification_interval_hours: 8)
      travel 4.hours
      skipped_dispatch = enqueue_hourly_slot(Time.current)
      perform_enqueued_jobs { perform_queued_slot(skipped_dispatch) }

      user.update!(notification_interval_hours: 2)
      travel 1.hour
      perform_enqueued_jobs { perform_queued_slot(skipped_dispatch) }
      perform_enqueued_jobs { perform_queued_slot(enqueue_hourly_slot(Time.current)) }

      expect(ScheduledTermPush.where(user: user).order(:slot_at).pluck(:slot_at)).to eq([start, start + 5.hours])
      expect(WebPush).to have_received(:payload_send).twice
    end

    it 'suppresses queued retries and new slots while paused and resumes without backfilling', :aggregate_failures do
      user.update!(notification_interval_hours: 2)
      subscription = create(:push_subscription, user: user)
      term
      allow(WebPush).to receive(:payload_send).and_raise(Net::ReadTimeout)
      start = Time.utc(2026, 7, 22, 12)
      travel_to(start)
      perform_enqueued_jobs(at: Time.current) { described_class.perform_now(user.id) }
      first_slot = ScheduledTermPush.where(user: user).sole

      user.update!(notifications_paused: true)
      allow(WebPush).to receive(:payload_send).and_return(nil)
      travel 1.minute
      perform_enqueued_jobs(at: Time.current)
      travel_to(start + 2.hours)
      skipped_dispatch = enqueue_hourly_slot(Time.current)
      perform_enqueued_jobs { perform_queued_slot(skipped_dispatch) }

      expect(first_slot.devices.sole).to have_attributes(attempts_count: 1, sent_at: nil)
      expect(ScheduledTermPush.where(user: user).sole).to eq(first_slot)

      user.update!(notifications_paused: false)
      travel 1.hour
      perform_enqueued_jobs { perform_queued_slot(skipped_dispatch) }
      perform_enqueued_jobs { perform_queued_slot(enqueue_hourly_slot(Time.current)) }

      expect(ScheduledTermPush.where(user: user).order(:slot_at).pluck(:slot_at)).to eq([start, start + 3.hours])
      expect(subscription.push_notification_deliveries.order(:id).pluck(:status)).to eq(%w[failed sent])
    end

    it 'chooses one term per slot and does not resend on duplicate dispatch or delivery', :aggregate_failures do
      first_subscription = create(:push_subscription, user: user)
      second_subscription = create(:push_subscription, user: user)
      term.update!(next_review_at: 1.minute.ago)
      second_term = source.terms.create!(phrase: 'bye', meaning: 'бувай')
      job = described_class.new(user.id)

      job.perform_now
      slot = ScheduledTermPush.find_by!(user: user)
      job.perform_now
      perform_enqueued_jobs
      job.perform_now

      expect(slot).to have_attributes(term: term, presentation_id: RecallSnapshot.read(slot.snapshot).presentation_id)
      expect(first_subscription.push_notification_deliveries.pluck(:term_id)).to eq([term.id])
      expect(second_subscription.push_notification_deliveries.pluck(:term_id)).to eq([term.id])
      expect(enqueued_jobs).to be_empty

      travel 1.hour
      perform_enqueued_jobs { job.perform_now }

      expect(ScheduledTermPush.where(user: user).order(:slot_at).pluck(:term_id)).to eq([term.id, second_term.id])
      expect(WebPush).to have_received(:payload_send).exactly(4).times
    end

    it 'skips dispatch jobs queued for a past hour' do
      create(:push_subscription, user: user)
      term
      job = described_class.new(user.id)
      job.enqueued_at = 1.hour.ago

      job.perform_now

      expect(enqueued_jobs).to be_empty
      expect(ScheduledTermPush).not_to exist
    end

    it 'skips missed recurring slots and sends only one current presentation to an account with cards',
       :aggregate_failures do
      subscription = create(:push_subscription, user: user)
      user_without_terms = create(:user, notification_allowed_start_hour: 0, notification_allowed_end_hour: 0)
      subscription_without_terms = create(:push_subscription, user: user_without_terms)
      term
      current_hour = Time.utc(2026, 7, 22, 19)
      travel_to(current_hour)
      missed_jobs = [3.hours, 2.hours, 1.hour].map { |delay| enqueue_hourly_slot(current_hour - delay) }
      current_job = enqueue_hourly_slot(current_hour)

      expect((missed_jobs + [current_job]).map(&:scheduled_at).uniq).to eq([current_job.scheduled_at])
      missed_jobs.each { |job| perform_queued_slot(job) }
      expect(ScheduledTermPush).not_to exist
      expect(enqueued_jobs).to be_empty

      perform_queued_slot(current_job)
      slot = ScheduledTermPush.sole
      device = slot.devices.find_by!(push_subscription: subscription)
      expect(slot).to have_attributes(user: user, slot_at: current_hour, term: term)
      expect(enqueued_jobs).to contain_exactly(hash_including(job: ScheduledTermPushDeliveryJob, args: [device.id]))
      perform_enqueued_jobs
      perform_queued_slot(current_job)

      expect(ScheduledTermPush.sole).to have_attributes(id: slot.id, presentation_id: slot.presentation_id)
      expect(enqueued_jobs).to be_empty
      expect(subscription.push_notification_deliveries.pluck(:term_id)).to eq([term.id])
      expect(subscription_without_terms.push_notification_deliveries).to be_empty
      expect(WebPush).to have_received(:payload_send).once do |endpoint:, message:, **|
        expect(endpoint).to eq(subscription.endpoint)
        expect(JSON.parse(message)).to include('term_id' => term.id, 'tag' => "review-#{slot.presentation_id}")
      end
    end

    it 'recovers pending devices for a decided recurring slot without resampling during quiet hours',
       :aggregate_failures do
      user.update!(notification_allowed_start_hour: 18, notification_allowed_end_hour: 20)
      first_subscription = create(:push_subscription, user: user)
      second_subscription = create(:push_subscription, user: user)
      term
      start = Time.utc(2026, 7, 22, 18)
      travel_to(start)
      dispatch = enqueue_hourly_slot(start)
      perform_queued_slot(dispatch)
      slot = ScheduledTermPush.where(user: user).sole
      ScheduledTermPushDeliveryJob.perform_now(slot.devices.find_by!(push_subscription: first_subscription).id)
      clear_enqueued_jobs

      replacement = source.terms.create!(phrase: 'bye')
      term.update!(learnt_at: start)
      travel 1.hour
      perform_queued_slot(enqueue_hourly_slot(Time.current))
      perform_enqueued_jobs

      travel 1.hour
      perform_queued_slot(dispatch)
      perform_enqueued_jobs

      expect(first_subscription.push_notification_deliveries.order(:id).pluck(:term_id)).to eq([term.id, replacement.id])
      expect(second_subscription.push_notification_deliveries.order(:id).pluck(:term_id)).to eq([replacement.id, term.id])
      expect(ScheduledTermPush.where(user: user).order(:slot_at).pluck(:slot_at, :term_id)).to eq(
        [[start, term.id], [start + 1.hour, replacement.id]]
      )
    end

    it 'completes an already-selected first delivery during quiet hours in the account time zone' do
      user.update!(notification_time_zone: 'Asia/Tokyo', notification_allowed_start_hour: 21,
                   notification_allowed_end_hour: 22)
      create(:push_subscription, user: user)
      term
      travel_to(Time.utc(2026, 7, 22, 12, 59, 25))
      described_class.perform_now(user.id)

      travel 2.minutes
      perform_enqueued_jobs(at: Time.current)

      expect(user.notifications_allowed_now?).to be(false)
      expect(ScheduledTermPush.where(user: user).sole.devices.sole.sent_at).to eq(Time.current)
      expect(term.reload.last_notified_at).to eq(Time.current)
    end

    it 'honors the saved cooldown and retry budget after a long queue delay', :aggregate_failures do
      user.update!(notification_allowed_start_hour: 12, notification_allowed_end_hour: 13)
      subscription = create(:push_subscription, user: user)
      term
      allow(WebPush).to receive(:payload_send).and_raise(Net::ReadTimeout)
      travel_to(Time.utc(2026, 7, 22, 12, 1))
      perform_enqueued_jobs(at: Time.current) { described_class.perform_now(user.id) }
      device = ScheduledTermPush.where(user: user).sole.devices.sole

      travel 5.hours
      perform_enqueued_jobs(at: Time.current)
      ScheduledTermPushDeliveryJob.perform_now(device.id)

      expect(WebPush).to have_received(:payload_send).twice
      expect(device.reload).to have_attributes(attempts_count: 2, next_attempt_at: 1.minute.from_now, sent_at: nil)

      allow(WebPush).to receive(:payload_send).and_return(nil)
      travel 1.minute
      perform_enqueued_jobs(at: Time.current)

      expect(subscription.push_notification_deliveries.order(:id).pluck(:status)).to eq(%w[failed failed sent])
      expect(device.reload).to have_attributes(attempts_count: 3, next_attempt_at: nil, sent_at: Time.current)
      expect(term.reload.last_notified_at).to eq(Time.current)
    end

    it 'keeps the device cooldown through a same-slot dispatch replay' do
      create(:push_subscription, user: user)
      term
      allow(WebPush).to receive(:payload_send).and_raise(Net::ReadTimeout)
      travel_to(Time.utc(2026, 7, 22, 12, 1))
      perform_enqueued_jobs(at: Time.current) { described_class.perform_now(user.id) }
      device = ScheduledTermPush.where(user: user).sole.devices.sole

      described_class.perform_now(user.id)
      ScheduledTermPushDeliveryJob.perform_now(device.id)
      perform_enqueued_jobs(at: Time.current)

      expect(WebPush).to have_received(:payload_send).once
      expect(device.reload).to have_attributes(attempts_count: 1, next_attempt_at: 1.minute.from_now, sent_at: nil)

      travel 1.minute
      perform_enqueued_jobs(at: Time.current)

      expect(WebPush).to have_received(:payload_send).twice
    end

    it 'caps persisted delivery attempts across multiple overlapping dispatches', :aggregate_failures do
      subscription = create(:push_subscription, user: user)
      term
      allow(WebPush).to receive(:payload_send).and_raise(Net::ReadTimeout)
      travel_to(Time.utc(2026, 7, 22, 12, 1))
      perform_enqueued_jobs(at: Time.current) { described_class.perform_now(user.id) }
      device = ScheduledTermPush.where(user: user).sole.devices.sole

      2.times do
        2.times { described_class.perform_now(user.id) }
        travel 1.minute
        perform_enqueued_jobs(at: Time.current)
      end
      described_class.perform_now(user.id)
      travel 1.minute
      expect { perform_enqueued_jobs(at: Time.current) }.to raise_error(PushNotificationSender::DeliveryError)
      perform_enqueued_jobs(at: Time.current)
      described_class.perform_now(user.id)
      ScheduledTermPushDeliveryJob.perform_now(device.id)

      expect(WebPush).to have_received(:payload_send).exactly(4).times
      expect(subscription.push_notification_deliveries.pluck(:status)).to eq(['failed'] * 4)
      expect(device.reload).to have_attributes(attempts_count: 4, next_attempt_at: nil, sent_at: nil)
      expect(enqueued_jobs).to be_empty
    end

    it 'handles a user deleted after the dispatch batch was loaded' do
      users = User.where(id: user.id)
      loaded_user = users.sole
      job = described_class.new(user.id)
      allow(job).to receive(:users_scope).with(user.id, kind_of(Time)).and_return(users)
      allow(users).to receive(:find_each).and_yield(loaded_user)
      user.destroy!

      job.perform_now

      expect(enqueued_jobs).to be_empty
    end

    it 'skips edited cards without choosing a replacement for the slot' do
      create(:push_subscription, user: user)
      term.update!(next_review_at: 1.minute.ago)
      source.terms.create!(phrase: 'bye')
      job = described_class.new(user.id)
      job.perform_now

      term.update_card({ phrase: 'hello there' })
      perform_enqueued_jobs
      perform_enqueued_jobs { job.perform_now }

      expect(ScheduledTermPush.where(user: user).sole.term).to eq(term)
      expect(WebPush).not_to have_received(:payload_send)
      expect(term.reload.last_notified_at).to be_nil
    end

    it 'preserves the slot after a card is deleted' do
      create(:push_subscription, user: user)
      term
      described_class.perform_now(user.id)
      slot = ScheduledTermPush.find_by!(user: user)
      source.terms.create!(phrase: 'bye')

      term.destroy!
      perform_enqueued_jobs
      perform_enqueued_jobs { described_class.perform_now(user.id) }

      expect(slot.reload.term_id).to be_nil
      expect(ScheduledTermPush.where(user: user).sole).to eq(slot)
      expect(WebPush).not_to have_received(:payload_send)
    end

    it 'skips devices whose subscription disappeared, was disabled, changed revision or moved', :aggregate_failures do
      removed = create(:push_subscription, user: user)
      disabled = create(:push_subscription, user: user)
      changed = create(:push_subscription, user: user)
      moved = create(:push_subscription, user: user)
      unchanged = create(:push_subscription, user: user)
      term
      described_class.perform_now(user.id)

      removed.destroy!
      disabled.update!(enabled: false)
      changed.update!(review_revision: changed.review_revision + 1)
      moved.update!(user: create(:user))
      create(:push_subscription, user: user)
      perform_enqueued_jobs
      perform_enqueued_jobs { described_class.perform_now(user.id) }

      expect(WebPush).to have_received(:payload_send).once.with(hash_including(endpoint: unchanged.endpoint))
      expect(PushNotificationDelivery.where(user: user).pluck(:push_subscription_id)).to eq([unchanged.id])
    end

    it 'stops a decided delivery if account notifications were switched off' do
      create(:push_subscription, user: user)
      term
      described_class.perform_now(user.id)

      user.update!(notifications_enabled: false)
      perform_enqueued_jobs

      expect(WebPush).not_to have_received(:payload_send)
      expect(term.reload.last_notified_at).to be_nil
    end

    it 'does not mark a card as shown when no device accepts the message' do
      subscription = create(:push_subscription, user: user)
      term
      allow(WebPush).to receive(:payload_send).and_raise(Net::ReadTimeout)

      perform_enqueued_jobs(at: Time.current) { described_class.perform_now(user.id) }

      expect(term.reload).to have_attributes(last_notified_at: nil, last_reviewed_at: nil, learning_score: 0)
      expect(subscription.push_notification_deliveries.pluck(:status)).to eq(['failed'])
    end

    def enqueue_hourly_slot(slot_at)
      allow(described_class).to receive(:queue_adapter_name).and_return('solid_queue')
      task = SolidQueue::RecurringTask.from_configuration(
        'send_hourly_term_notifications', class: described_class.name, schedule: 'every hour'
      )
      job = task.enqueue(at: slot_at)
      SolidQueue::Job.find(job.provider_job_id)
    end

    def perform_queued_slot(job)
      ActiveJob::Base.execute(job.arguments.merge('provider_job_id' => job.id))
    end
  end

  context 'with overlapping dispatch jobs' do
    self.use_transactional_tests = false

    it 'persists one selection and identical jobs for the same account and slot' do
      user = create(:user, notification_allowed_start_hour: 0, notification_allowed_end_hour: 0)
      source = user.sources.create!(title: 'Words', push_enabled: true)
      source.terms.create!(phrase: 'hello')
      source.terms.create!(phrase: 'bye')
      create(:push_subscription, user: user)
      allow(ScheduledTermPushDeliveryJob).to receive(:enqueue_device)
      travel_to(Time.utc(2026, 7, 22, 12))

      ready = Queue.new
      start = Queue.new
      workers = Array.new(2) do
        Thread.new do
          ready << true
          start.pop
          ScheduledTermPush.connection_pool.with_connection { described_class.perform_now(user.id) }
        end
      end
      2.times { ready.pop }
      2.times { start << true }
      workers.each(&:value)

      slot = ScheduledTermPush.where(user: user).sole
      expect(ScheduledTermPushDeliveryJob).to have_received(:enqueue_device).with(slot.devices.sole).twice
    ensure
      user&.destroy!
    end
  end
end
