# frozen_string_literal: true

RSpec.describe 'Scheduled push reviews', type: :request do
  include ActiveJob::TestHelper
  include ActiveSupport::Testing::TimeHelpers

  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'Vocabulary') }
  let(:subscription) { create(:push_subscription, user: owner) }

  before { allow(TermPushCadence).to receive(:daily_focus_sent_today?).and_return(true) }

  around do |example|
    original_adapter = ActiveJob::Base.queue_adapter
    ActiveJob::Base.queue_adapter = :test
    example.run
  ensure
    ActiveJob::Base.queue_adapter = original_adapter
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
      owner.update!(translation_language: 'uk')
      term = source.terms.create!(phrase: 'bank', meaning: 'банк', priority: 8, success_count: 2)
      practice_path = "/api/v1/sources/#{source.id}/practice"
      recall_path = "/api/v1/sources/#{source.id}/terms/#{term.id}/recall"

      travel 1.second
      deliver_scheduled_review
      push = open_review(messages.sole, term)
      started = source.terms.create!(phrase: 'tree', meaning: 'дерево', success_count: 1)
      post practice_path, as: :json
      expect(json_response).to include(card: a_hash_including(id: term.id, meaning: 'банк'))
      web_snapshot = json_response.fetch(:snapshot)

      travel 1.minute
      expect do
        patch '/api/v1/current_user', params: { user: { translation_language: 'pl' } }, as: :json
      end.not_to change { [term, started].map { |record| record.reload.attributes } }
      expect(response).to have_http_status(:ok)
      expect(owner.reload.translation_language).to eq('pl')
      expect(open_review(messages.sole, term)).to eq(push)

      answer_review(push, 'remember')
      expect(response).to have_http_status(:ok)
      expect(json_response[:card]).to include(id: term.id, success_count: 3, meaning: 'банк', learnt: true)

      post recall_path, params: { snapshot: web_snapshot, answer: 'remember' }, as: :json
      expect(response).to have_http_status(:ok)
      expect(json_response[:card]).to include(id: term.id, success_count: 4, meaning: 'банк', learnt: true)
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

    it 'delivers to the browser after remote sign-out and accepts its review after sign-in', :aggregate_failures do
      remote_id = owner.user_sessions.sole.id
      administrator = open_session
      administrator.host! 'api.example.test'
      administrator.https!
      credentials = { session: { email: owner.email, password: owner.password } }
      administrator.post '/api/v1/sessions', params: credentials, as: :json
      administrator.delete "/api/v1/user_sessions/#{remote_id}", as: :json
      expect(administrator.response).to have_http_status(:no_content)

      term = source.terms.create!(phrase: 'bridge')
      travel 1.minute
      deliver_scheduled_review
      push = Rack::Utils.parse_query(URI.parse(messages.sole.fetch(:url)).query)
      answer_review(push, 'remember')
      expect(response).to have_http_status(:unauthorized)

      post '/api/v1/sessions', params: credentials, as: :json
      expect(open_review(messages.sole, term)).to eq(push)
      answer_review(push, 'remember')
      expect(response).to have_http_status(:ok)
      expect(term.reload.success_count).to eq(1)
    end

    it 'sends an ungraded review with both actions when every card is untranslated', :aggregate_failures do
      cards = %w[bridge lantern].map { |phrase| source.terms.create!(phrase: phrase) }

      travel 1.minute
      expect do
        perform_enqueued_jobs { MinuteTermPushJob.perform_later }
      end.not_to change { learning_state(*cards) }

      payload = messages.sole
      card = source.terms.find(payload.fetch(:term_id))
      push = open_review(payload, card)
      expect(json_response).to include(meaning: nil, success_count: 0)

      expect { answer_review(push, 'remember') }.to change { card.reload.success_count }.from(0).to(1)
      expect(response).to have_http_status(:ok)
      expect(json_response.fetch(:card)).to include(id: card.id, success_count: 1)
    end

    it 'sends immediate translation feedback to the device that answers Forgot', :aggregate_failures do
      second_device = create(:push_subscription, user: owner)
      term = source.terms.create!(phrase: 'bank', meaning: 'берег', success_count: 4)

      travel 1.minute
      perform_enqueued_jobs { MinuteTermPushJob.perform_now(owner.id) }
      expect(messages.size).to eq(2)
      expect(WebPush).to have_received(:payload_send).with(hash_including(endpoint: second_device.endpoint)).once
      push = open_review(messages.uniq.sole, term)
      expect(json_response).to include(learnt: false)
      review = second_device.push_notification_deliveries.find_by!(notification_type: 'term_review')

      travel 1.minute
      expect { answer_review(push, 'forgot', device: second_device) }.to have_enqueued_job(PushRecallFeedbackJob)
        .with(review.id).once
      expect(response).to have_http_status(:ok)
      receipt = json_response
      expect(receipt.fetch(:card)).to include(
        meaning: 'берег', success_count: 3, learnt_at: nil
      )
      expect(term.reload).to have_attributes(success_count: 3, learnt_at: nil)

      expect { perform_enqueued_jobs(at: Time.current) }
        .not_to change { term.reload.attributes }
      expect(messages.size).to eq(3)
      feedback_text = "#{term.phrase} - #{term.meaning}"
      expect(messages.last).to include(term_id: term.id, body: feedback_text, url: "/terms?term_id=#{term.id}")
      expect(messages.last).not_to have_key(:actions)
      expect(WebPush).to have_received(:payload_send)
        .with(hash_including(endpoint: second_device.endpoint, message: a_string_including(feedback_text))).once
      expect(WebPush).to have_received(:payload_send).with(hash_including(endpoint: subscription.endpoint)).once
      expect(subscription.push_notification_deliveries.sole).to have_attributes(body: term.phrase, status: 'sent')

      travel 1.minute
      expect_push_replay_rejected(term) { answer_review(push, 'forgot') }
      expect(enqueued_jobs).to be_empty
      expect(messages.size).to eq(3)
    end

    it 'updates an untranslated card after Forgot without requesting feedback', :aggregate_failures do
      term = source.terms.create!(phrase: 'bank', success_count: 1)

      travel 1.minute
      perform_enqueued_jobs { MinuteTermPushJob.perform_now(owner.id) }
      push = open_review(messages.sole, term)
      expect(json_response).to include(meaning: nil, success_count: 1)

      travel 1.minute
      expect { answer_review(push, 'forgot') }.not_to have_enqueued_job
      expect(response).to have_http_status(:ok)
      expect(json_response.fetch(:card)).to include(
        meaning: nil, success_count: 0, learnt_at: nil
      )
      expect(term.reload).to have_attributes(meaning: nil, success_count: 0)
      expect(WebPush).to have_received(:payload_send).once
    end

    it 'scores separate web and push presentations opened before either answer', :aggregate_failures do
      term = source.terms.create!(phrase: 'bank', success_count: 1)
      travel 1.minute
      perform_enqueued_jobs { MinuteTermPushJob.perform_now(owner.id) }
      push = open_review(messages.sole, term)
      expect(json_response).to include(success_count: 1, learnt_at: nil)
      web = present_in_practice
      expect(web.fetch(:card)).to include(id: term.id, success_count: 1, learnt_at: nil)
      web_snapshot = web.fetch(:snapshot)
      web_id = RecallSnapshot.read(web_snapshot).presentation_id
      push_id = push.fetch('push_review')
      expect(web_id).not_to eq(push_id)

      answer_review(push, 'remember')
      expect(response).to have_http_status(:ok)
      push_receipt = json_response
      expect(push_receipt.fetch(:card)).to include(id: term.id, success_count: 2, learnt_at: nil)

      travel 1.minute
      web_receipt = remember_card(term, web_snapshot)
      expect(web_receipt).to include(newly_learnt: true)
      expect(web_receipt.fetch(:card)).to include(
        id: term.id, success_count: 3,
        learnt_at: Time.current.as_json
      )
      expect(term.reload).to have_attributes(success_count: 3, learnt_at: Time.current)

      travel 1.minute
      expect_push_replay_rejected(term) { answer_review(push, 'remember') }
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

    def expect_push_replay_rejected(term, &action)
      expect(&action).not_to change { term.reload.attributes }
      expect(response).to have_http_status(:conflict)
    end
  end

  def deliver_scheduled_review
    perform_enqueued_jobs { MinuteTermPushJob.perform_now(owner.id) }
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
    terms.map { |term| term.reload.attributes.except('updated_at', 'last_reviewed_at') }
  end
end
