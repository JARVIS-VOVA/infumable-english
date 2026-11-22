# frozen_string_literal: true

RSpec.describe 'Push reviews', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'Vocabulary') }
  let(:term) { source.terms.create!(phrase: 'bank', meaning: 'берег') }
  let(:subscription) { create(:push_subscription, user: owner) }
  let(:review) { create_review(Time.current) }

  before do
    host! 'api.example.test'
    https!
    login_as_account(owner)
    record_delivery(subscription)
  end

  it 'records the first answer once across devices and rejects a conflicting answer', :aggregate_failures do
    second = create(:push_subscription, user: owner)
    record_delivery(second)

    answer_review
    expect(response).to have_http_status(:ok)
    expect(response.headers['Cache-Control']).to eq('no-store')
    first_result = json_response
    expect(first_result[:card]).to include(learning_score: 1, success_count: 1)
    expect(term.reload.next_review_at).to be_present

    answer_review(device: second)
    expect(json_response).to eq(first_result)
    answer_review('forgot', device: second)
    expect(response).to have_http_status(:conflict)
    expect(term.reload).to have_attributes(learning_score: 1, success_count: 1)
  end

  it 'keeps web and push answers independent and never grades on GET', :aggregate_failures do
    get "/api/v1/terms/#{term.id}", params: { mark_learnt_term_id: term.id, push_review: review.presentation_id }
    expect(response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(learning_score: 0, success_count: 0, last_reviewed_at: nil)
    get path
    expect(response).to have_http_status(:not_found)

    web = RecallSnapshot.issue(source: source, term: term, channel: 'web')
    post "/api/v1/sources/#{source.id}/terms/#{term.id}/recall",
         params: { snapshot: web, answer: 'remember' }, as: :json
    answer_review
    expect(response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(learning_score: 2, success_count: 2)
  end

  it 'schedules read-only feedback once for a translated word', :aggregate_failures do
    allow(PushRecallFeedbackJob).to receive(:perform_later)
    term.update!(learning_score: 3, learnt_at: 1.day.ago)

    2.times { answer_review('forgot') }

    expect(response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(learning_score: 2, learnt_at: nil, next_review_at: be_a(Time))
    expect(PushRecallFeedbackJob).to have_received(:perform_later).with(review.id, subscription.id, 0).once
  end

  it 'records Forgot without requesting a translation when none exists', :aggregate_failures do
    allow(PushRecallFeedbackJob).to receive(:perform_later)
    term.update!(meaning: nil)
    review.update!(snapshot: fresh_snapshot_for_same_presentation)

    answer_review('forgot')

    expect(response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(meaning: nil, learning_score: 0, next_review_at: be_a(Time))
    expect(PushRecallFeedbackJob).not_to have_received(:perform_later)
  end

  it 'rejects logout and keeps the old review revoked after a new sign-in and re-enable', :aggregate_failures do
    delete '/api/v1/sessions', params: { push_endpoint: subscription.endpoint }, as: :json
    expect(response).to have_http_status(:ok)
    expect(subscription.reload).to have_attributes(enabled: false, review_revision: 1)
    answer_review
    expect(response).to have_http_status(:unauthorized)

    login_as_account(owner)
    subscription.update!(enabled: true)
    answer_review
    expect(response).to have_http_status(:not_found)
    expect(term.reload).to have_attributes(learning_score: 0, last_reviewed_at: nil)
  end

  it 'rejects an old push when the same browser signs in to another account', :aggregate_failures do
    other_owner = create(:user)
    post '/api/v1/push_subscriptions', params: { subscription: proof_for(subscription) }, as: :json
    expect(response).to have_http_status(:created)

    login_as_account(other_owner)
    expect(response).to have_http_status(:ok)
    get '/api/v1/current_user', as: :json
    expect(json_response).to include(id: other_owner.id)
    expect(subscription.reload).to have_attributes(user_id: owner.id, enabled: false)

    expect { answer_review }.not_to change { [term.reload.attributes, source.learning_actions.count] }
    expect(response).to have_http_status(:not_found)
  end

  it 'rejects the old push after a device transfer and accepts a new one after transfer back', :aggregate_failures do
    other_owner = create(:user)
    other_browser = open_browser(other_owner)
    expect(other_browser.response).to have_http_status(:ok)
    other_browser.post '/api/v1/push_subscriptions', params: { subscription: proof_for(subscription) }, as: :json
    expect(other_browser.response).to have_http_status(:created)
    expect(subscription.reload).to have_attributes(user_id: other_owner.id, enabled: true)

    expect do
      answer_review(client: other_browser)
      expect(other_browser.response).to have_http_status(:not_found)
      answer_review
      expect(response).to have_http_status(:not_found)
    end.not_to change { [term.reload.attributes, source.learning_actions.count] }

    post '/api/v1/push_subscriptions', params: { subscription: proof_for(subscription) }, as: :json
    expect(response).to have_http_status(:created)
    expect(subscription.reload).to have_attributes(user_id: owner.id, enabled: true)

    expect { answer_review }.not_to change { [term.reload.attributes, source.learning_actions.count] }
    expect(response).to have_http_status(:not_found)

    travel 1.hour
    fresh_review = create_review(Time.current.beginning_of_hour)
    record_delivery(subscription, scheduled_review: fresh_review)
    answer_review(scheduled_review: fresh_review)
    expect(response).to have_http_status(:ok)
    expect(json_response.fetch(:card)).to include(id: term.id, learning_score: 1, success_count: 1)
    expect(term.reload).to have_attributes(learning_score: 1, success_count: 1)
    expect(source.learning_actions.pluck(:action_id)).to eq([fresh_review.presentation_id])
  end

  it 'revokes earlier pushes after logout without a known endpoint and leaves other sessions active',
     :aggregate_failures do
    post '/api/v1/push_subscriptions', params: { subscription: proof_for(subscription) }, as: :json
    expect(response).to have_http_status(:created)

    browser = open_browser(owner)
    other_browser = open_browser(owner)
    other_device = create(:push_subscription, user: owner)

    travel 1.minute
    earlier = create_review(1.hour.ago.beginning_of_hour)
    record_delivery(subscription, scheduled_review: earlier)
    record_delivery(other_device, scheduled_review: earlier)

    browser.delete '/api/v1/sessions', as: :json
    expect(browser.response).to have_http_status(:ok)
    expect(subscription.reload).to have_attributes(enabled: true, review_revision: 0)
    expect(other_device.reload).to have_attributes(enabled: true, review_revision: 0)

    answer_review(client: browser, scheduled_review: earlier)
    expect(browser.response).to have_http_status(:unauthorized)

    travel 1.second
    login_as_account(owner, client: browser)
    answer_review(client: browser, scheduled_review: earlier)
    expect(browser.response).to have_http_status(:not_found)
    expect(term.reload).to have_attributes(learning_score: 0, last_reviewed_at: nil)

    answer_review(device: other_device, client: other_browser, scheduled_review: earlier)
    expect(other_browser.response).to have_http_status(:ok)

    travel 1.second
    current = create_review(Time.current.beginning_of_hour)
    record_delivery(subscription, scheduled_review: current)
    answer_review(client: browser, scheduled_review: current)
    expect(browser.response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(learning_score: 2, success_count: 2)
  end

  it 'lets a legacy session answer after a different browser signs in again', :aggregate_failures do
    browser = open_browser(owner)
    legacy_browser = open_browser
    legacy_device = create(:push_subscription, user: owner)
    record_delivery(legacy_device)

    travel 1.minute
    browser.delete '/api/v1/sessions', as: :json
    login_as_account(owner, client: browser)
    answer_review(client: browser)
    expect(browser.response).to have_http_status(:not_found)

    answer_review(device: legacy_device, client: legacy_browser)
    expect(legacy_browser.response).to have_http_status(:unauthorized)
    # NOTE: Simulate Warden loading the authenticated user from an old, unmarked cookie.
    login_as(owner.reload, scope: :user, event: :fetch)
    answer_review(device: legacy_device, client: legacy_browser)
    expect(legacy_browser.response).to have_http_status(:ok)
    expect(term.reload.learning_score).to eq(1)
  end

  it 'rejects another device, invalid browser keys, and a forged origin', :aggregate_failures do
    other_device = create(:push_subscription, user: owner)
    review.devices.create!(push_subscription: other_device, review_revision: other_device.review_revision)
    answer_review(device: other_device)
    expect(response).to have_http_status(:not_found)

    wrong_keys = proof_for(subscription).deep_merge(keys: { auth: 'wrong-key' })
    post path, params: { term_id: term.id, answer: 'remember', subscription: wrong_keys }, as: :json
    expect(response).to have_http_status(:not_found)

    post path, params: { term_id: term.id, answer: 'remember', subscription: proof_for(subscription) },
               headers: { 'Origin' => 'https://other.example' }, as: :json
    expect(response).to have_http_status(:forbidden)
    expect(term.reload.learning_score).to eq(0)
  end

  it 'rejects a stale card revision and a reset cycle', :aggregate_failures do
    term.update!(meaning: 'банк')
    answer_review
    expect(response).to have_http_status(:conflict)

    review.update!(snapshot: fresh_snapshot_for_same_presentation)
    source.update!(learning_epoch: source.learning_epoch + 1)
    answer_review
    expect(response).to have_http_status(:conflict)
    expect(term.reload.learning_score).to eq(0)
  end

  describe 'deletion' do
    it 'removes the card and its receipts while keeping the imported counts', :aggregate_failures do
      matching_card = create_matching_card
      file_counts, form_count = record_import_counts
      delivery = record_push_history
      receipt = record_push_answer
      sibling = source.terms.create!(phrase: 'King')

      expect do
        delete "/api/v1/terms/#{term.id}", as: :json
      end.not_to change { matching_card.reload.attributes }

      expect(response).to have_http_status(:ok)
      expect(source.terms.pluck(:id)).to eq([sibling.id])
      expect(LearningAction.exists?(receipt.id)).to be(false)
      expect(file_counts.reload.frequencies).to eq('bank' => 2)
      expect(form_count.reload.occurrences).to eq(2)
      expect_old_review_rejected(delivery, matching_card)
    end

    it 'removes the source, its cards, learning actions and imported counts', :aggregate_failures do
      matching_card = create_matching_card
      file_counts, form_count = record_import_counts
      delivery = record_push_history
      record_push_answer
      unanswered_review = create_review(1.hour.ago)
      record_delivery(subscription, scheduled_review: unanswered_review)
      source.terms.create!(phrase: 'King')
      source.learning_actions.create!(action_id: SecureRandom.uuid, request_digest: 'reset',
                                      result: { learning_epoch: source.learning_epoch })

      expect do
        delete "/api/v1/sources/#{source.id}", as: :json
      end.not_to change { matching_card.reload.attributes }

      expect(response).to have_http_status(:no_content)
      expect(Source.exists?(source.id)).to be(false)
      expect(Term.exists?(source_id: source.id)).to be(false)
      expect(LearningAction.exists?(source_id: source.id)).to be(false)
      expect(SourceTextInput.exists?(file_counts.id)).to be(false)
      expect(SourcePhraseFrequency.exists?(form_count.id)).to be(false)
      expect_old_review_rejected(delivery, matching_card)

      expect { answer_review(scheduled_review: unanswered_review) }.not_to(change(LearningAction, :count))
      expect(response).to have_http_status(:not_found)
    end

    it 'rejects the answer when the source is deleted just after the card is read', :aggregate_failures do
      cards = owner.terms
      allow(owner).to receive(:terms).and_return(cards)
      allow(cards).to receive(:find).with(term.id).and_wrap_original do |find, id|
        find.call(id).tap { source.destroy! }
      end
      login_as(owner, scope: :user, event: :fetch)

      answer_review

      expect(response).to have_http_status(:not_found)
      expect(Source.exists?(source.id)).to be(false)
      expect(LearningAction.exists?(term_id: term.id)).to be(false)
    end

    def create_matching_card
      other_source = owner.sources.create!(title: 'Another dictionary')
      other_source.terms.create!(
        phrase: 'BANK', meaning: 'берег', learning_score: 4, learning_threshold: 4, rules_version: 1,
        success_count: 7, learnt_at: 4.days.ago, spacing_step: 2, next_review_at: 6.days.from_now,
        last_reviewed_at: 1.day.ago, last_notified_at: 2.days.ago
      )
    end

    def record_import_counts
      file_counts = source.text_inputs.create!(fingerprint: 'subtitle', frequencies: { bank: 2 })
      form_count = source.phrase_frequencies.create!(phrase_key: 'bank', occurrences: 2)
      [file_counts, form_count]
    end

    def record_push_history
      subscription.push_notification_deliveries.create!(
        user: owner, term: term, title: 'bank', body: 'Remember the meaning?', url: "/terms/#{term.id}",
        status: 'sent', sent_at: Time.current
      )
    end

    def record_push_answer
      term.update!(learning_score: 2, learning_threshold: 3, success_count: 2)
      answer_review
      expect(response).to have_http_status(:ok)
      expect(term.reload).to have_attributes(learning_score: 3, learnt: true)
      source.learning_actions.sole
    end

    def expect_old_review_rejected(delivery, matching_card)
      expect(review.reload.term_id).to be_nil
      expect(review.devices.sole.sent_at).to be_present
      expect(delivery.reload.term_id).to be_nil

      action_count = LearningAction.count
      expect do
        answer_review
        expect(response).to have_http_status(:not_found)
        answer_review('forgot', term_id: matching_card.id)
        expect(response).to have_http_status(:not_found)
      end.not_to change { matching_card.reload.attributes }
      expect(LearningAction.count).to eq(action_count)
    end
  end

  it 'rejects malformed answers, browser proof and persisted snapshots', :aggregate_failures do
    answer_review('learn_again')
    expect(response).to have_http_status(:bad_request)
    post path, params: { term_id: term.id, answer: 'remember', subscription: [] }, as: :json
    expect(response).to have_http_status(:bad_request)
    post path, params: { term_id: term.id, answer: 'remember', subscription: { endpoint: 2, keys: { p256dh: 'key', auth: 'key' } } },
               as: :json
    expect(response).to have_http_status(:bad_request)

    review.update!(snapshot: RecallSnapshot.issue(source: source, term: term, channel: 'web'))
    answer_review
    expect(response).to have_http_status(:bad_request)
  end

  it 'rejects a persisted push snapshot for a different card' do
    other_card = source.terms.create!(phrase: 'shore')
    review.update!(snapshot: fresh_snapshot_for_same_presentation(other_card))

    answer_review

    expect(response).to have_http_status(:bad_request)
  end

  def create_review(slot_at)
    snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'push')
    ScheduledTermPush.create!(
      user: owner, term: term, slot_at: slot_at, snapshot: snapshot,
      presentation_id: RecallSnapshot.read(snapshot).presentation_id
    )
  end

  def record_delivery(device, scheduled_review: review)
    scheduled_review.devices.create!(
      push_subscription: device, review_revision: device.review_revision, sent_at: Time.current
    )
  end

  def path(scheduled_review = review)
    "/api/v1/push_reviews/#{scheduled_review.presentation_id}/answer"
  end

  def open_browser(user = nil)
    open_session do |browser|
      browser.host! 'api.example.test'
      browser.https!
      login_as_account(user, client: browser) if user
    end
  end

  def login_as_account(user, client: self)
    client.post '/api/v1/sessions', params: { session: { email: user.email, password: user.password } }, as: :json
  end

  def answer_review(answer = 'remember', device: subscription, client: self, scheduled_review: review, term_id: term.id)
    client.post path(scheduled_review), params: { term_id: term_id, answer: answer, subscription: proof_for(device) },
                                        as: :json
  end

  def proof_for(device)
    { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }
  end

  def fresh_snapshot_for_same_presentation(card = term)
    signed = RecallSnapshot.issue(source: source, term: card, channel: 'push')
    verifier = Rails.application.message_verifier(:recall_snapshot)
    data = verifier.verified(signed, purpose: RecallSnapshot::PURPOSE)
    data[-1] = review.presentation_id
    verifier.generate(data, purpose: RecallSnapshot::PURPOSE)
  end
end
