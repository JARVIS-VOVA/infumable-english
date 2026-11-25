# frozen_string_literal: true

RSpec.describe 'Scheduled push reviews', type: :request do
  include ActiveJob::TestHelper
  include ActiveSupport::Testing::TimeHelpers

  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'Vocabulary', push_enabled: true) }
  let(:subscription) { create(:push_subscription, user: owner) }

  around do |example|
    original_adapter = ActiveJob::Base.queue_adapter
    ActiveJob::Base.queue_adapter = :test
    example.run
  ensure
    ActiveJob::Base.queue_adapter = original_adapter
  end

  it 'delivers and scores each meaning of the same prompt independently', :aggregate_failures do
    messages = []
    allow(WebPushConfig).to receive(:vapid).and_return({})
    allow(WebPush).to receive(:payload_send) { |message:, **| messages << JSON.parse(message, symbolize_names: true) }

    travel_to(Time.utc(2026, 7, 22, 12)) do
      host! 'api.example.test'
      https!
      post '/api/v1/sessions', params: { session: { email: owner.email, password: owner.password } }, as: :json
      expect(response).to have_http_status(:ok)
      subscription
      financial = source.terms.create!(phrase: 'bank', meaning: 'банк',
                                       learning_score: 2, success_count: 2, next_review_at: 1.minute.ago)
      riverside = source.terms.create!(phrase: 'bank', meaning: 'берег',
                                       learning_score: 1, success_count: 1, next_review_at: 30.minutes.from_now)
      other_source = owner.sources.create!(title: 'Other dictionary')
      match = other_source.terms.create!(phrase: 'BANK', meaning: 'банк')

      travel 1.minute
      expect { deliver_scheduled_review }.not_to change { learning_state(financial, riverside) }
      first = open_review(messages.sole, financial)
      expect(financial.reload.last_notified_at).to eq(Time.current)

      travel 1.hour
      expect { deliver_scheduled_review }.not_to change { learning_state(financial, riverside) }
      expect(messages.size).to eq(2)
      second = open_review(messages.last, riverside)
      expect(second.fetch('push_review')).not_to eq(first.fetch('push_review'))
      expect(riverside.reload.last_notified_at).to eq(Time.current)
      expect(source.learning_actions).to be_empty

      expect { answer_review(first, 'remember', riverside.id) }.not_to change { learning_state(financial, riverside) }
      expect(response).to have_http_status(:not_found)
      expect { answer_review(first, 'remember') }.not_to change { riverside.reload.attributes }
      expect(response).to have_http_status(:ok)
      expect(json_response[:card]).to include(id: financial.id, learning_score: 3, success_count: 3, learnt: true)
      expect(financial.reload).to have_attributes(learnt_at: Time.current, next_review_at: 1.day.from_now)
      expect(match.reload).to have_attributes(
        learning_score: 3, learnt_at: Time.current, next_review_at: 1.day.from_now, success_count: 0
      )

      expect do
        perform_enqueued_jobs { answer_review(second, 'forgot') }
      end.not_to change { financial.reload.attributes }
      expect(response).to have_http_status(:ok)
      expect(json_response[:card]).to include(id: riverside.id, learning_score: 0, success_count: 1, learnt: false)
      expect(riverside.reload).to have_attributes(learnt_at: nil, next_review_at: 5.minutes.from_now)
      expect(source.learning_actions.order(:id).pluck(:term_id)).to eq([financial.id, riverside.id])
      expect(messages.size).to eq(3)
      expect(messages.last).to include(term_id: riverside.id, body: 'bank - берег')
      expect(messages.last).not_to have_key(:actions)
    end
  end

  it 'advances the long schedule from separate early push and web answers up to 30 days', :aggregate_failures do
    messages = []
    allow(WebPushConfig).to receive(:vapid).and_return({})
    allow(WebPush).to receive(:payload_send) { |message:, **| messages << JSON.parse(message, symbolize_names: true) }

    travel_to(Time.utc(2026, 7, 22, 12)) do
      host! 'api.example.test'
      https!
      post '/api/v1/sessions', params: { session: { email: owner.email, password: owner.password } }, as: :json
      expect(response).to have_http_status(:ok)
      subscription
      term = source.terms.create!(phrase: 'bank', meaning: 'банк', learning_score: 2, success_count: 2,
                                  next_review_at: 1.minute.ago)
      practice_path = "/api/v1/sources/#{source.id}/practice"
      recall_path = "/api/v1/sources/#{source.id}/terms/#{term.id}/recall"

      post practice_path, as: :json
      post recall_path, params: { snapshot: json_response.fetch(:snapshot), answer: 'remember' }, as: :json
      expect(response).to have_http_status(:ok)
      learnt_at = Time.current.as_json
      expect(json_response[:card]).to include(learnt_at: learnt_at, next_review_at: 1.day.from_now.as_json)

      travel 1.hour
      deliver_scheduled_review
      push = open_review(messages.sole, term)
      post practice_path, as: :json
      web_snapshot = json_response.fetch(:snapshot)

      travel 1.minute
      answer_review(push, 'remember')
      expect(response).to have_http_status(:ok)
      expect(json_response[:card]).to include(learning_score: 3, success_count: 4, learnt_at: learnt_at,
                                             next_review_at: 3.days.from_now.as_json)

      travel 1.minute
      post recall_path, params: { snapshot: web_snapshot, answer: 'remember' }, as: :json
      expect(response).to have_http_status(:ok)
      expect(json_response[:card]).to include(learning_score: 3, success_count: 5, learnt_at: learnt_at,
                                             next_review_at: 7.days.from_now.as_json)

      [6, 7].each do |success_count|
        travel 1.day
        post practice_path, as: :json
        expect(response).to have_http_status(:ok)
        post recall_path, params: { snapshot: json_response.fetch(:snapshot), answer: 'remember' }, as: :json
        expect(response).to have_http_status(:ok)
        expect(json_response[:card]).to include(learning_score: 3, success_count:, learnt_at: learnt_at,
                                               next_review_at: 30.days.from_now.as_json)
      end
      expect(term.reload).to have_attributes(success_count: 7, next_review_at: 30.days.from_now)
    end
  end

  it 'keeps an open practice card and a sent push usable after changing the target language', :aggregate_failures do
    messages = []
    allow(WebPushConfig).to receive(:vapid).and_return({})
    allow(WebPush).to receive(:payload_send) { |message:, **| messages << JSON.parse(message, symbolize_names: true) }

    travel_to(Time.utc(2026, 7, 22, 12)) do
      host! 'api.example.test'
      https!
      post '/api/v1/sessions', params: { session: { email: owner.email, password: owner.password } }, as: :json
      subscription
      source.update!(target_language: 'uk', learning_epoch: 4)
      frequency = source.phrase_frequencies.create!(phrase_key: 'bank', occurrences: 8)
      term = source.terms.create!(phrase: 'bank', meaning: 'банк', learnt_at: 2.days.ago, learning_score: 3,
                                  success_count: 3, spacing_step: 0, next_review_at: 1.minute.ago)
      practice_path = "/api/v1/sources/#{source.id}/practice"
      recall_path = "/api/v1/sources/#{source.id}/terms/#{term.id}/recall"

      travel 1.second
      deliver_scheduled_review
      push = open_review(messages.sole, term)
      started = source.terms.create!(phrase: 'tree', meaning: 'дерево', learning_score: 1,
                                     success_count: 1, next_review_at: 5.minutes.from_now)
      post practice_path, as: :json
      expect(json_response).to include(card: a_hash_including(id: term.id, meaning: 'банк'), learning_epoch: 4)
      web_snapshot = json_response.fetch(:snapshot)

      travel 1.minute
      expect do
        patch "/api/v1/sources/#{source.id}", params: { source: { target_language: 'pl' } }, as: :json
      end.not_to change { [term, started, frequency].map { |record| record.reload.attributes } }
      expect(response).to have_http_status(:accepted)
      expect(source.reload).to have_attributes(target_language: 'pl', learning_epoch: 4)
      expect(open_review(messages.sole, term)).to eq(push)

      answer_review(push, 'remember')
      expect(response).to have_http_status(:ok)
      expect(json_response[:card]).to include(id: term.id, success_count: 4, meaning: 'банк', learnt: true)

      post recall_path, params: { snapshot: web_snapshot, answer: 'remember' }, as: :json
      expect(response).to have_http_status(:ok)
      expect(json_response[:card]).to include(id: term.id, success_count: 5, meaning: 'банк', learnt: true)
    end
  end

  context 'with a signed-in account and a registered device' do
    let(:messages) { [] }

    around do |example|
      travel_to(Time.utc(2026, 7, 22, 12)) { example.run }
    end

    before do
      allow(WebPushConfig).to receive(:vapid).and_return({})
      allow(WebPush).to receive(:payload_send) { |message:, **| messages << JSON.parse(message, symbolize_names: true) }
      host! 'api.example.test'
      https!
      post '/api/v1/sessions', params: { session: { email: owner.email, password: owner.password } }, as: :json
      subscription
    end

    it 'uses each source’s opt-in and suppresses an already queued delivery when switched off', :aggregate_failures do
      other = owner.sources.create!(title: 'Other dictionary')
      second = other.terms.create!(phrase: 'second')
      deliver_scheduled_review
      expect(ScheduledTermPush.where(user: owner)).not_to exist
      expect(messages).to be_empty

      first = source.terms.create!(phrase: 'first')
      owner.sources.create!(title: 'Empty dictionary', push_enabled: true)
      HourlyTermPushJob.perform_now(owner.id)
      queued_slot = ScheduledTermPush.where(user: owner).sole
      expect(queued_slot.term).to eq(first)

      patch "/api/v1/sources/#{other.id}", params: { source: { push_enabled: true } }, as: :json
      expect(response).to have_http_status(:accepted)
      expect(json_response).to include(push_enabled: true)
      get '/api/v1/sources'
      expect(json_response.fetch(:data)).to include(a_hash_including(id: source.id, push_enabled: true),
                                                    a_hash_including(id: other.id, push_enabled: true))

      expect do
        patch "/api/v1/sources/#{source.id}", params: { source: { push_enabled: false } }, as: :json
      end.not_to change { [source.reload.learning_epoch, first.reload.attributes] }
      expect(response).to have_http_status(:accepted)
      expect(json_response).to include(push_enabled: false, settings_revision: 1)
      perform_enqueued_jobs
      expect(queued_slot.devices.sole).to have_attributes(sent_at: nil, attempts_count: 0)
      expect(messages).to be_empty
      expect(present_in_practice.dig(:card, :id)).to eq(first.id)

      travel 1.hour
      deliver_scheduled_review
      expect(messages.sole).to include(term_id: second.id)
    end

    it 'sends due reviews once before new cards in order of observed text frequency', :aggregate_failures do
      due_learnt = source.terms.create!(phrase: 'known', learnt_at: 1.day.ago, next_review_at: 1.minute.ago)
      next_due = source.terms.create!(phrase: 'started', next_review_at: 30.minutes.from_now,
                                      last_reviewed_at: 1.day.ago, last_notified_at: 15.minutes.ago)
      source.terms.create!(phrase: 'future', next_review_at: 1.day.from_now)
      source.terms.create!(phrase: 'sent', last_notified_at: 1.day.ago)
      source.terms.create!(phrase: 'reviewed', last_reviewed_at: 1.day.ago)
      source.terms.create!(phrase: 'manual', priority: 1_000)
      common = source.terms.create!(phrase: 'often')
      rare = source.terms.create!(phrase: 'scarce', meaning: 'рідко', priority: 500)
      SourceProcessor.new(text: 'Often often OFTEN scarce sent sent sent sent reviewed reviewed reviewed reviewed',
                          source_id: source.id).call

      [due_learnt, next_due, common, rare].each do |expected|
        deliver_scheduled_review
        expect(messages.last).to include(term_id: expected.id)
        expect(expected.reload.last_notified_at).to eq(Time.current)
        travel 1.hour
      end

      expect(messages.size).to eq(4)
      expect(due_learnt.reload.next_review_at).to be < Time.current
      expect(next_due.reload.next_review_at).to be < Time.current
      expect(common.reload).to have_attributes(learning_score: 0, last_reviewed_at: nil, next_review_at: nil)
    end

    it 'shows a different new card in the next slot and starts learning only after an answer', :aggregate_failures do
      rare = source.terms.create!(phrase: 'lantern', meaning: 'ліхтар')
      common = source.terms.create!(phrase: 'bridge', meaning: 'міст')
      source.phrase_frequencies.create!(phrase_key: 'lantern', occurrences: 1)
      source.phrase_frequencies.create!(phrase_key: 'bridge', occurrences: 5)

      travel 1.minute
      first_sent_at = Time.current
      expect { deliver_scheduled_review }.not_to change { learning_state(common, rare) }
      push = open_review(messages.sole, common)
      expect(common.reload).to have_attributes(
        last_notified_at: first_sent_at, learning_score: 0, success_count: 0,
        last_reviewed_at: nil, next_review_at: nil, learnt_at: nil
      )
      expect(rare.reload.last_notified_at).to be_nil

      travel 1.hour
      expect { deliver_scheduled_review }.not_to change { learning_state(common, rare) }
      expect(messages.pluck(:term_id)).to eq([common.id, rare.id])
      expect(rare.reload.last_notified_at).to eq(Time.current)
      expect(common.reload.last_notified_at).to eq(first_sent_at)
      expect(source.learning_actions).to be_empty

      travel 1.minute
      expect { answer_review(push, 'remember') }.not_to change { rare.reload.attributes }
      expect(response).to have_http_status(:ok)
      expect(common.reload).to have_attributes(
        last_notified_at: first_sent_at, learning_score: 1, success_count: 1,
        last_reviewed_at: Time.current, next_review_at: 5.minutes.from_now, learnt_at: nil
      )
      expect(source.learning_actions.sole).to have_attributes(term_id: common.id, action_id: push.fetch('push_review'))
    end

    it 'persists the review state after two successes and one failure across web and push', :aggregate_failures do
      allow(ENV).to receive(:fetch).and_call_original
      allow(ENV).to receive(:fetch).with('RECALL_SCORE_THRESHOLD').and_return('2')
      term = source.terms.create!(phrase: 'bank', content_version: 4, learning_epoch: 1)
      initial_due_at = 5.minutes.from_now
      web = present_in_practice
      expect(web.fetch(:card)).to include(next_review_kind: 'short', next_review_at: initial_due_at.as_json)

      travel 1.minute
      first_receipt = remember_card(term, web.fetch(:snapshot))
      versions = { content_version: 4, learning_epoch: 1, learning_threshold: 2, rules_version: 1 }
      expect(term.reload.attributes.symbolize_keys).to include(
        **versions, learning_score: 1, success_count: 1, last_reviewed_at: Time.current, last_notified_at: nil,
        next_review_at: initial_due_at, next_review_kind: 'short', spacing_step: nil, learnt_at: nil
      )

      travel_to initial_due_at
      sent_at = Time.current
      deliver_scheduled_review
      push = open_review(messages.sole, term)
      expect(term.reload.last_notified_at).to eq(sent_at)

      travel 1.minute
      answer_review(push, 'remember')
      expect(response).to have_http_status(:ok)
      second_receipt = json_response
      expect(second_receipt.fetch(:card)).to include(next_review_kind: 'long', next_review_at: 1.day.from_now.as_json)
      expect(term.reload.attributes.symbolize_keys).to include(
        **versions, learning_score: 2, success_count: 2, last_reviewed_at: Time.current, last_notified_at: sent_at,
        next_review_at: 1.day.from_now, next_review_kind: 'long', spacing_step: 0, learnt_at: Time.current
      )

      travel 1.minute
      post "/api/v1/sources/#{source.id}/terms/#{term.id}/recall",
           params: { snapshot: present_in_practice.fetch(:snapshot), answer: 'forgot' }, as: :json
      expect(response).to have_http_status(:ok)
      expect(json_response.fetch(:card)).to include(learning_score: 1, success_count: 2, next_review_kind: 'short',
                                                   next_review_at: 5.minutes.from_now.as_json)
      expect(term.reload.attributes.symbolize_keys).to include(
        **versions, learning_score: 1, success_count: 2, last_reviewed_at: Time.current, last_notified_at: sent_at,
        next_review_at: 5.minutes.from_now, next_review_kind: 'short', spacing_step: nil, learnt_at: nil
      )

      expect(source.learning_actions.order(:id).pluck(:rules_version, :learning_threshold)).to eq([[1, 2]] * 3)
      expect_replay(term, first_receipt) { remember_card(term, web.fetch(:snapshot)) }
      expect_replay(term, second_receipt) { answer_review(push, 'remember') }
    end

    it 'rotates extra practice by oldest latest activity across all cards', :aggregate_failures do
      recently_sent = source.terms.create!(phrase: 'recently sent', priority: 1_000,
                                           last_reviewed_at: 8.days.ago, last_notified_at: 1.day.ago)
      recently_reviewed = source.terms.create!(phrase: 'recently reviewed',
                                               last_reviewed_at: 3.days.ago, last_notified_at: 7.days.ago)
      sent_only = source.terms.create!(phrase: 'sent only', last_notified_at: 4.days.ago)
      learnt = source.terms.create!(phrase: 'learnt', learnt_at: 5.days.ago, learning_score: 3, success_count: 4,
                                    last_reviewed_at: 5.days.ago, next_review_at: 1.day.from_now)
      cards = [learnt, sent_only, recently_reviewed, recently_sent]

      cards.each do |expected|
        expect { deliver_scheduled_review }.not_to change { learning_state(*cards) }
        expect(expected.reload.last_notified_at).to eq(Time.current)
        travel 1.hour
      end

      expect(messages.pluck(:term_id)).to eq(cards.map(&:id))
      expect(source.learning_actions).to be_empty
    end

    it 'sends an ungraded review with both actions when every card is untranslated', :aggregate_failures do
      cards = %w[bridge lantern].map { |phrase| source.terms.create!(phrase: phrase) }

      travel 1.minute
      expect do
        perform_enqueued_jobs { HourlyTermPushJob.perform_later }
      end.not_to change { learning_state(*cards) }

      payload = messages.sole
      card = source.terms.find(payload.fetch(:term_id))
      push = open_review(payload, card)
      expect(json_response).to include(meaning: nil, learning_score: 0, success_count: 0, next_review_at: nil)
      expect(source.learning_actions).to be_empty

      expect { answer_review(push, 'remember') }.to change { card.reload.learning_score }.from(0).to(1)
      expect(response).to have_http_status(:ok)
      expect(json_response.fetch(:card)).to include(id: card.id, learning_score: 1, success_count: 1)
      expect(source.learning_actions.pluck(:term_id)).to eq([card.id])
    end

    it 'scores two scheduled pushes for the same card even before the short review is due', :aggregate_failures do
      term = source.terms.create!(phrase: 'bank', meaning: 'берег')

      travel 58.minutes
      first_slot_at = Time.current.beginning_of_hour
      perform_enqueued_jobs { HourlyTermPushJob.perform_now(owner.id) }
      first = open_review(messages.sole, term)
      expect(json_response).to include(learning_score: 0, success_count: 0, learnt_at: nil, next_review_at: nil)

      travel 1.minute
      answer_review(first, 'remember')
      expect(response).to have_http_status(:ok)
      first_receipt = json_response
      due_at = 5.minutes.from_now
      expect(first_receipt.fetch(:card)).to include(
        learning_score: 1, success_count: 1, learnt_at: nil, next_review_kind: 'short', next_review_at: due_at.as_json
      )
      expect(term.reload).to have_attributes(learning_score: 1, success_count: 1, learnt_at: nil, next_review_at: due_at)

      travel 1.minute
      perform_enqueued_jobs { HourlyTermPushJob.perform_now(owner.id) }
      expect(messages.size).to eq(2)
      second = open_review(messages.last, term)
      presentations = [first.fetch('push_review'), second.fetch('push_review')]
      slots = ScheduledTermPush.where(user: owner, term: term).order(:slot_at)
      expect(slots.pluck(:slot_at, :presentation_id)).to eq([
        [first_slot_at, presentations.first], [first_slot_at + 1.hour, presentations.last]
      ])
      expect(slots.pluck(:snapshot).uniq.size).to eq(2)

      travel 1.minute
      expect(Time.current).to be < due_at
      answer_review(second, 'remember')
      expect(response).to have_http_status(:ok)
      second_receipt = json_response
      expect(second_receipt.fetch(:card)).to include(
        learning_score: 2, success_count: 2, learnt_at: nil, next_review_kind: 'short', next_review_at: due_at.as_json
      )
      expect(term.reload).to have_attributes(learning_score: 2, success_count: 2, learnt_at: nil, next_review_at: due_at)

      expect_replay(term, first_receipt) { answer_review(first, 'remember') }
      expect_replay(term, second_receipt) { answer_review(second, 'remember') }
      expect(source.learning_actions.order(:id).pluck(:action_id)).to eq(presentations)
    end

    it 'sends immediate translation feedback to the device that answers Forgot', :aggregate_failures do
      second_device = create(:push_subscription, user: owner)
      term = source.terms.create!(phrase: 'bank', meaning: 'берег', learning_score: 3, success_count: 4,
                                  learnt_at: 1.day.ago, next_review_at: 1.day.from_now)

      travel 1.minute
      perform_enqueued_jobs { HourlyTermPushJob.perform_now(owner.id) }
      expect(messages.size).to eq(2)
      expect(WebPush).to have_received(:payload_send).with(hash_including(endpoint: second_device.endpoint)).once
      push = open_review(messages.uniq.sole, term)
      expect(json_response).to include(learnt: true, next_review_kind: 'long')
      review = ScheduledTermPush.find_by!(presentation_id: push.fetch('push_review'))

      travel 1.minute
      expect { answer_review(push, 'forgot', device: second_device) }.to have_enqueued_job(PushRecallFeedbackJob)
        .with(review.id, second_device.id, second_device.review_revision).once
      expect(response).to have_http_status(:ok)
      receipt = json_response
      due_at = 5.minutes.from_now
      expect(receipt.fetch(:card)).to include(
        meaning: 'берег', learning_score: 2, success_count: 4, learnt_at: nil, next_review_kind: 'short',
        next_review_at: due_at.as_json
      )
      expect(term.reload).to have_attributes(learning_score: 2, success_count: 4, learnt_at: nil, next_review_at: due_at)
      expect(source.learning_actions.pluck(:action_id)).to eq([review.presentation_id])

      expect { perform_enqueued_jobs(at: Time.current) }
        .not_to change { [term.reload.attributes, source.learning_actions.count] }
      expect(messages.size).to eq(3)
      expect(messages.last).to include(term_id: term.id, body: 'bank - берег', url: "/terms?term_id=#{term.id}")
      expect(messages.last).not_to have_key(:actions)
      expect(WebPush).to have_received(:payload_send)
        .with(hash_including(endpoint: second_device.endpoint, message: a_string_including('bank - берег'))).once
      expect(WebPush).to have_received(:payload_send).with(hash_including(endpoint: subscription.endpoint)).once
      expect(subscription.push_notification_deliveries.sole).to have_attributes(body: 'bank', status: 'sent')

      travel 1.minute
      expect_replay(term, receipt) { answer_review(push, 'forgot') }
      expect(enqueued_jobs).to be_empty
      expect(messages.size).to eq(3)
    end

    it 'updates an untranslated card after Forgot without requesting feedback', :aggregate_failures do
      term = source.terms.create!(phrase: 'bank', learning_score: 1, success_count: 1, next_review_at: 1.day.from_now)

      travel 1.minute
      perform_enqueued_jobs { HourlyTermPushJob.perform_now(owner.id) }
      push = open_review(messages.sole, term)
      expect(json_response).to include(meaning: nil, learning_score: 1, success_count: 1)

      travel 1.minute
      expect { answer_review(push, 'forgot') }.not_to have_enqueued_job
      expect(response).to have_http_status(:ok)
      due_at = 5.minutes.from_now
      expect(json_response.fetch(:card)).to include(
        meaning: nil, learning_score: 0, success_count: 1, learnt_at: nil, next_review_kind: 'short',
        next_review_at: due_at.as_json
      )
      expect(term.reload).to have_attributes(meaning: nil, learning_score: 0, next_review_at: due_at)
      expect(source.learning_actions.pluck(:action_id)).to eq([push.fetch('push_review')])
      expect(WebPush).to have_received(:payload_send).once
    end

    it 'keeps a new card at zero and schedules a short review after Forgot on a scheduled push', :aggregate_failures do
      term = source.terms.create!(phrase: 'bank')

      travel 1.minute
      perform_enqueued_jobs { HourlyTermPushJob.perform_now(owner.id) }
      push = open_review(messages.sole, term)
      expect(json_response).to include(learning_score: 0, success_count: 0, next_review_at: nil)

      travel 1.minute
      answer_review(push, 'forgot')
      expect(response).to have_http_status(:ok)
      due_at = 5.minutes.from_now
      expect(json_response.fetch(:card)).to include(
        learning_score: 0, success_count: 0, learnt_at: nil, next_review_kind: 'short', next_review_at: due_at.as_json
      )
      expect(term.reload).to have_attributes(learning_score: 0, success_count: 0, learnt_at: nil, next_review_at: due_at)
    end

    it 'rejects an old push answer and skips an old queued delivery after a source reset', :aggregate_failures do
      source.update!(learning_epoch: 4)
      term = source.terms.create!(phrase: 'bank', meaning: 'берег', learning_score: 1, success_count: 1)
      slots = ScheduledTermPush.where(user: owner)

      travel 1.minute
      perform_enqueued_jobs { HourlyTermPushJob.perform_now(owner.id) }
      push = open_review(messages.sole, term)
      delivered_slot = slots.find_by!(presentation_id: push.fetch('push_review'))
      expect(term.reload.last_notified_at).to eq(Time.current)

      travel 1.hour
      HourlyTermPushJob.perform_now(owner.id)
      queued_slot = slots.find_by!(slot_at: Time.current.beginning_of_hour)
      queued_device = queued_slot.devices.sole
      expect(ScheduledTermPushDeliveryJob).to have_been_enqueued.with(queued_device.id).once

      source_path = "/api/v1/sources/#{source.id}"
      get source_path
      action_id = SecureRandom.uuid
      reset = { snapshot: json_response.fetch(:reset_progress_snapshot), action_id: action_id }
      2.times do
        post "#{source_path}/reset_progress", params: reset, as: :json
        expect(response).to have_http_status(:ok)
        expect(json_response).to eq(learning_epoch: 5)
      end
      expect(term.reload).to have_attributes(learning_score: 0, success_count: 0, last_notified_at: nil)

      expect do
        answer_review(push, 'remember')
        expect(response).to have_http_status(:conflict)
        perform_enqueued_jobs
      end.not_to change { term.reload.attributes }
      expect(ScheduledTermPushDeliveryJob).to have_been_performed.with(queued_device.id).once
      expect(source.reload.learning_epoch).to eq(5)
      expect(source.learning_actions.pluck(:action_id)).to eq([action_id])
      expect(slots.pluck(:id)).to contain_exactly(delivered_slot.id, queued_slot.id)
      expect(queued_device.reload).to have_attributes(attempts_count: 0, sent_at: nil)
      expect(messages.size).to eq(1)
    end

    it 'presents a card as new in push and practice after its translation is cleared', :aggregate_failures do
      progress = { learning_score: 3, success_count: 4, learnt_at: 1.day.ago, next_review_at: 1.day.from_now }
      term = source.terms.create!(phrase: 'bank', meaning: 'берег', **progress)
      sibling = source.terms.create!(phrase: 'bank', meaning: 'банк', **progress)

      expect do
        patch "/api/v1/terms/#{term.id}", params: { term: { meaning: nil }, expected_content_version: 0 }, as: :json
        expect(response).to have_http_status(:accepted)
        expect(json_response).to include(id: term.id, content_version: 1, meaning: nil, learning_score: 0,
                                         success_count: 0, learnt_at: nil, next_review_at: nil)

        travel 1.minute
        perform_enqueued_jobs { HourlyTermPushJob.perform_now(owner.id) }
        open_review(messages.sole, term)
        expect(json_response).to include(content_version: 1, meaning: nil, learning_score: 0, success_count: 0,
                                         learnt_at: nil, next_review_at: nil)

        lesson = present_in_practice
        expect(lesson.fetch(:snapshot)).to be_present
        expect(lesson.fetch(:card)).to include(id: term.id, content_version: 1, meaning: nil, learning_score: 0,
                                               success_count: 0, learnt_at: nil, next_review_at: 5.minutes.from_now.as_json)
      end.not_to change { sibling.reload.attributes }
    end

    it 'learns an untranslated card across dictionary, web and push and resets it after translation',
       :aggregate_failures do
      term = source.terms.create!(phrase: 'bank')
      get "/api/v1/sources/#{source.id}/terms", params: { learnt: false }
      expect(response).to have_http_status(:ok)
      card = json_response.fetch(:data).sole
      expect(card).to include(id: term.id, learning_score: 0, success_count: 0, learnt_at: nil)
      dictionary_snapshot = card.fetch(:learning_snapshot)
      dictionary_action = SecureRandom.uuid

      dictionary_receipt = remember_card(term, dictionary_snapshot, action_id: dictionary_action)
      expect(dictionary_receipt.fetch(:card)).to include(
        id: term.id, learning_score: 1, success_count: 1, learnt_at: nil
      )

      travel 5.minutes
      web = present_in_practice
      expect(web.fetch(:card)).to include(id: term.id, learning_score: 1, success_count: 1, learnt_at: nil)
      web_snapshot = web.fetch(:snapshot)
      web_receipt = remember_card(term, web_snapshot)
      expect(web_receipt.fetch(:card)).to include(id: term.id, learning_score: 2, success_count: 2, learnt_at: nil)

      travel 55.minutes
      perform_enqueued_jobs { HourlyTermPushJob.perform_now(owner.id) }
      push = open_review(messages.sole, term)
      expect(json_response).to include(learning_score: 2, success_count: 2, learnt_at: nil)
      answer_review(push, 'remember')
      expect(response).to have_http_status(:ok)
      push_receipt = json_response
      expect(push_receipt).to include(newly_learnt: true)
      expect(push_receipt.fetch(:card)).to include(
        id: term.id, learning_score: 3, success_count: 3,
        learnt_at: Time.current.as_json, next_review_at: 1.day.from_now.as_json
      )
      expect(term.reload).to have_attributes(learning_score: 3, success_count: 3, learnt_at: Time.current,
                                             next_review_at: 1.day.from_now)

      travel 1.minute
      expect_replay(term, dictionary_receipt) do
        remember_card(term, dictionary_snapshot, action_id: dictionary_action)
      end
      expect_replay(term, web_receipt) { remember_card(term, web_snapshot) }
      expect_replay(term, push_receipt) { answer_review(push, 'remember') }
      expect(source.learning_actions.order(:id).pluck(:term_id, :action_id)).to eq([
        [term.id, dictionary_action], [term.id, RecallSnapshot.read(web_snapshot).presentation_id],
        [term.id, push.fetch('push_review')]
      ])

      learnt_card = present_in_practice
      expect(learnt_card.fetch(:card)).to include(id: term.id, meaning: nil, learnt: true)
      patch "/api/v1/terms/#{term.id}", params: {
        term: { meaning: 'банк' }, expected_content_version: learnt_card.fetch(:card).fetch(:content_version)
      }, as: :json
      expect(response).to have_http_status(:accepted)
      expect(json_response).to include(id: term.id, meaning: 'банк', learning_score: 0, success_count: 0,
                                       learnt_at: nil, next_review_at: nil)

      post "/api/v1/sources/#{source.id}/terms/#{term.id}/recall",
           params: { snapshot: learnt_card.fetch(:snapshot), answer: 'remember' }, as: :json
      expect(response).to have_http_status(:conflict)
      expect(term.reload).to have_attributes(meaning: 'банк', learning_score: 0, success_count: 0,
                                             learnt_at: nil, next_review_at: nil)
    end

    it 'includes a new push card in due web reviews even when the web working set is full', :aggregate_failures do
      roster = Array.new(20) { |index| source.terms.create!(phrase: format('Card %02d', index)) }
      oldest_web_card = roster.first
      first_web_due_at = 5.minutes.from_now
      roster.each do |card|
        lesson = present_in_practice
        expect(lesson.dig(:card, :id)).to eq(card.id)
        remember_card(card, lesson.fetch(:snapshot))
      end
      push_card = source.terms.create!(phrase: 'bank', meaning: 'берег')

      travel 1.minute
      expect do
        deliver_scheduled_review
      end.not_to change { learning_state(push_card) }
      push = open_review(messages.sole, push_card)
      full = present_in_practice
      expect(full.dig(:card, :id)).to eq(oldest_web_card.id)
      expect(full.fetch(:progress)).to include(learning_count: 20, new_count: 1)

      travel 1.minute
      answer_review(push, 'remember')
      expect(response).to have_http_status(:ok)
      push_due_at = 5.minutes.from_now
      expect(json_response.fetch(:card)).to include(
        id: push_card.id, learning_score: 1, success_count: 1, learnt_at: nil,
        next_review_kind: 'short', next_review_at: push_due_at.as_json
      )

      # NOTE: Keep the oldest web review ahead in extra practice but due after the push card.
      later_web_due_at = push_due_at + 1.minute
      oldest_web_card.update!(next_review_at: later_web_due_at)
      travel_to first_web_due_at
      roster.drop(1).each do |card|
        lesson = present_in_practice
        expect(lesson.dig(:card, :id)).to eq(card.id)
        remember_card(card, lesson.fetch(:snapshot))
      end

      travel_to push_due_at - 1.second
      expect(present_in_practice.fetch(:card)).to include(
        id: oldest_web_card.id, next_review_at: later_web_due_at.as_json
      )
      travel_to push_due_at
      due = present_in_practice
      expect(due.fetch(:card)).to include(id: push_card.id, learning_score: 1, success_count: 1, learnt_at: nil,
                                          next_review_kind: 'short', next_review_at: push_due_at.as_json)
      expect(due.fetch(:progress)).to include(learning_count: 21, new_count: 0)
    end

    it 'scores separate web and push presentations opened before either answer', :aggregate_failures do
      term = source.terms.create!(phrase: 'bank', learning_score: 1, success_count: 1,
                                  next_review_at: 1.minute.from_now)
      travel 1.minute
      perform_enqueued_jobs { HourlyTermPushJob.perform_now(owner.id) }
      push = open_review(messages.sole, term)
      expect(json_response).to include(learning_score: 1, success_count: 1, learnt_at: nil)
      web = present_in_practice
      expect(web.fetch(:card)).to include(id: term.id, learning_score: 1, success_count: 1, learnt_at: nil)
      web_snapshot = web.fetch(:snapshot)
      web_id = RecallSnapshot.read(web_snapshot).presentation_id
      push_id = push.fetch('push_review')
      expect(web_id).not_to eq(push_id)
      expect(source.learning_actions).to be_empty

      answer_review(push, 'remember')
      expect(response).to have_http_status(:ok)
      push_receipt = json_response
      expect(push_receipt.fetch(:card)).to include(id: term.id, learning_score: 2, success_count: 2, learnt_at: nil)

      travel 1.minute
      web_receipt = remember_card(term, web_snapshot)
      expect(web_receipt).to include(newly_learnt: true)
      expect(web_receipt.fetch(:card)).to include(
        id: term.id, learning_score: 3, success_count: 3,
        learnt_at: Time.current.as_json, next_review_at: 1.day.from_now.as_json
      )
      expect(term.reload).to have_attributes(learning_score: 3, success_count: 3, learnt_at: Time.current,
                                             next_review_at: 1.day.from_now)

      travel 1.minute
      expect_replay(term, push_receipt) { answer_review(push, 'remember') }
      expect_replay(term, web_receipt) { remember_card(term, web_snapshot) }
      expect(source.learning_actions.order(:id).pluck(:term_id, :action_id)).to eq(
        [[term.id, push_id], [term.id, web_id]]
      )
    end

    def present_in_practice
      post "/api/v1/sources/#{source.id}/practice", as: :json
      expect(response).to have_http_status(:ok)
      json_response
    end

    def remember_card(term, snapshot, **options)
      post "/api/v1/sources/#{source.id}/terms/#{term.id}/recall",
           params: { snapshot: snapshot, answer: 'remember', **options }, as: :json
      expect(response).to have_http_status(:ok)
      json_response
    end

    def expect_replay(term, receipt, &action)
      expect(&action).not_to change { [term.reload.attributes, source.learning_actions.count] }
      expect(response).to have_http_status(:ok)
      expect(json_response).to eq(receipt)
    end
  end

  def deliver_scheduled_review
    perform_enqueued_jobs { HourlyTermPushJob.perform_now(owner.id) }
  end

  def open_review(payload, term)
    expect(payload).to include(term_id: term.id, body: term.phrase, actions: [
      { action: 'remember', title: 'Remember' }, { action: 'forgot', title: 'Forgot' }
    ])

    url = URI.parse(payload.fetch(:url))
    expect(url.path).to eq('/terms')
    query = Rack::Utils.parse_query(url.query)
    expect(query.fetch('term_id')).to eq(term.id.to_s)
    expect do
      get "/api/v1/terms/#{query.fetch('term_id')}", params: query
    end.not_to change { term.reload.attributes }
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(id: term.id, phrase: term.phrase, meaning: term.meaning)
    query
  end

  def answer_review(query, answer, term_id = query.fetch('term_id'), device: subscription)
    proof = { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }
    post "/api/v1/push_reviews/#{query.fetch('push_review')}/answer",
         params: { term_id: term_id, answer: answer, subscription: proof }, as: :json
  end

  def learning_state(*terms)
    terms.map { |term| term.reload.attributes.except('updated_at', 'last_notified_at') }
  end
end
