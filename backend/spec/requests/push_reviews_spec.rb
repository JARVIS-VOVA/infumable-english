# frozen_string_literal: true

RSpec.describe 'Push reviews', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'Vocabulary') }
  let(:term) { source.terms.create!(phrase: 'bank', meaning: 'берег') }
  let(:subscription) { create(:push_subscription, user: owner) }
  let(:review) { create_review }

  before do
    host! 'api.example.test'
    https!
    login_as_account(owner)
    record_delivery(subscription)
  end

  it 'records the first answer once across devices and rejects a conflicting answer', :aggregate_failures do
    second = create(:push_subscription, user: owner)
    second_delivery = record_delivery(second)
    first_delivery = subscription.push_notification_deliveries.sole

    answer_review
    expect(response).to have_http_status(:ok)
    expect(response.headers['Cache-Control']).to eq('no-store')
    first_result = json_response
    expect(first_result[:card]).to include(success_count: 1)
    expect(term.reload.last_reviewed_at).to be_present
    expect(first_delivery.reload.metadata).to include('answered' => true, 'answer' => 'remember')

    term.update_card({ meaning: 'bank' })
    prior_progress = term.reload.attributes
    answer_review('forgot', device: second)
    expect(response).to have_http_status(:conflict)
    expect(json_response).to include(code: 'push_review_answered')
    expect(second_delivery.reload.metadata).to include('late_answer' => 'forgot')
    expect(second_delivery.metadata).not_to have_key('answered')
    expect(term.reload.attributes).to eq(prior_progress)
  end

  it 'reports and acknowledges only answered notifications delivered to this browser', :aggregate_failures do
    second = create(:push_subscription, user: owner)
    second_delivery = record_delivery(second)
    unrelated = record_delivery(second, scheduled_review: create_review)
    answer_review

    ids = [review.presentation_id, unrelated.metadata.fetch('presentation_id')]
    params = { presentation_ids: ids, subscription: proof_for(second), expected_user_id: owner.id }
    post '/api/v1/push_reviews/answered', params: params, as: :json
    expect(json_response).to eq(presentation_ids: [review.presentation_id])
    expect(second_delivery.reload.metadata).not_to have_key('dismissed_at')

    post '/api/v1/push_reviews/dismissed', params: params, as: :json
    expect(response).to have_http_status(:no_content)
    expect(second_delivery.reload.metadata).to have_key('dismissed_at')
    expect(unrelated.reload.metadata).not_to have_key('dismissed_at')
  end

  it 'keeps web and push answers independent and never grades on GET', :aggregate_failures do
    get "/api/v1/terms/#{term.id}", params: { mark_learnt_term_id: term.id, push_review: review.presentation_id }
    expect(response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(success_count: 0, last_reviewed_at: nil)
    get path
    expect(response).to have_http_status(:not_found)

    web = RecallSnapshot.issue(source: source, term: term, channel: 'web')
    post "/api/v1/sources/#{source.id}/terms/#{term.id}/recall",
         params: { snapshot: web, answer: 'remember' }, as: :json
    answer_review
    expect(response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(success_count: 2)
  end

  it 'schedules read-only feedback once for a translated word', :aggregate_failures do
    allow(PushRecallFeedbackJob).to receive(:perform_later)
    term.update!(success_count: 3, learnt_at: 1.day.ago)

    answer_review('forgot')
    expect(response).to have_http_status(:ok)
    answer_review('forgot')
    expect(response).to have_http_status(:conflict)
    expect(term.reload).to have_attributes(success_count: 2, learnt_at: nil, last_reviewed_at: be_a(Time))
    expect(PushRecallFeedbackJob).to have_received(:perform_later).with(subscription.push_notification_deliveries.sole.id).once
  end

  it 'records Forgot without requesting a translation when none exists', :aggregate_failures do
    allow(PushRecallFeedbackJob).to receive(:perform_later)
    term.update!(meaning: nil)
    replace_review_snapshot(fresh_snapshot_for_same_presentation)

    answer_review('forgot')

    expect(response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(meaning: nil, success_count: 0, last_reviewed_at: be_a(Time))
    expect(PushRecallFeedbackJob).not_to have_received(:perform_later)
  end

  it 'rejects logout and keeps the old review revoked after a new sign-in and re-enable', :aggregate_failures do
    delete '/api/v1/sessions', params: { push_endpoint: subscription.endpoint }, as: :json
    expect(response).to have_http_status(:ok)
    expect(subscription.reload).not_to be_enabled
    answer_review
    expect(response).to have_http_status(:unauthorized)

    login_as_account(owner)
    subscription.update!(enabled: true)
    answer_review
    expect(response).to have_http_status(:not_found)
    expect(term.reload).to have_attributes(success_count: 0, last_reviewed_at: nil)
  end

  it 'accepts an existing review after reenabling the same owned subscription', :aggregate_failures do
    subscription.update!(enabled: false)
    answer_review
    expect(response).to have_http_status(:not_found)

    subscription.update!(enabled: true)
    answer_review
    expect(response).to have_http_status(:ok)
    expect(term.reload.success_count).to eq(1)
  end

  it 'revokes delivered reviews for a signed-out browser even with an earlier authenticated session',
     :aggregate_failures do
    browser = open_browser(owner)
    travel 1.second
    earlier = create_review
    delivery = record_delivery(subscription, scheduled_review: earlier)

    delete '/api/v1/sessions', params: { push_endpoint: subscription.endpoint }, as: :json
    subscription.reload.update!(enabled: true)

    answer_review(client: browser, scheduled_review: earlier)
    expect(browser.response).to have_http_status(:not_found)
    expect(term.reload.last_reviewed_at).to be_nil
    expect(delivery.reload).to have_attributes(push_subscription_id: subscription.id, status: 'sent')
  end

  it 'accepts an existing review with current browser keys after rotation', :aggregate_failures do
    old_proof = proof_for(subscription)
    subscription.update!(auth: SecureRandom.urlsafe_base64(16))

    post path, params: { term_id: term.id, answer: 'remember', subscription: old_proof }, as: :json
    expect(response).to have_http_status(:not_found)
    answer_review
    expect(response).to have_http_status(:ok)
    expect(term.reload.success_count).to eq(1)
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

    expect { answer_review }.not_to change { term.reload.attributes }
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
    end.not_to change { term.reload.attributes }

    post '/api/v1/push_subscriptions', params: { subscription: proof_for(subscription) }, as: :json
    expect(response).to have_http_status(:created)
    expect(subscription.reload).to have_attributes(user_id: owner.id, enabled: true)

    expect { answer_review }.not_to change { term.reload.attributes }
    expect(response).to have_http_status(:not_found)

    travel 1.hour
    fresh_review = create_review(Time.current.beginning_of_hour)
    record_delivery(subscription, scheduled_review: fresh_review)
    answer_review(scheduled_review: fresh_review)
    expect(response).to have_http_status(:ok)
    expect(json_response.fetch(:card)).to include(id: term.id, success_count: 1)
    expect(term.reload).to have_attributes(success_count: 1)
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
    expect(subscription.reload).to be_enabled
    expect(other_device.reload).to be_enabled

    answer_review(client: browser, scheduled_review: earlier)
    expect(browser.response).to have_http_status(:unauthorized)

    travel 1.second
    login_as_account(owner, client: browser)
    answer_review(client: browser, scheduled_review: earlier)
    expect(browser.response).to have_http_status(:not_found)
    expect(term.reload).to have_attributes(success_count: 0, last_reviewed_at: nil)

    answer_review(device: other_device, client: other_browser, scheduled_review: earlier)
    expect(other_browser.response).to have_http_status(:ok)

    travel 1.second
    current = create_review(Time.current.beginning_of_hour)
    record_delivery(subscription, scheduled_review: current)
    answer_review(client: browser, scheduled_review: current)
    expect(browser.response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(success_count: 2)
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
    expect(term.reload.success_count).to eq(1)
  end

  it 'rejects another device, invalid browser keys, and a forged origin', :aggregate_failures do
    other_device = create(:push_subscription, user: owner)
    answer_review(device: other_device)
    expect(response).to have_http_status(:not_found)

    wrong_keys = proof_for(subscription).deep_merge(keys: { auth: 'wrong-key' })
    post path, params: { term_id: term.id, answer: 'remember', subscription: wrong_keys }, as: :json
    expect(response).to have_http_status(:not_found)

    post path, params: { term_id: term.id, answer: 'remember', subscription: proof_for(subscription) },
               headers: { 'Origin' => 'https://other.example' }, as: :json
    expect(response).to have_http_status(:forbidden)
    expect(term.reload.success_count).to eq(0)
  end

  it 'rejects a stale card revision and accepts the refreshed presentation', :aggregate_failures do
    term.update!(meaning: 'банк')
    answer_review
    expect(response).to have_http_status(:conflict)

    replace_review_snapshot(fresh_snapshot_for_same_presentation)
    answer_review
    expect(response).to have_http_status(:ok)
    expect(term.reload.success_count).to eq(1)
  end

  it 'keeps the delivery log after deleting a card and rejects its old answer', :aggregate_failures do
    delivery = subscription.push_notification_deliveries.sole
    term.destroy!

    answer_review

    expect(response).to have_http_status(:not_found)
    expect(delivery.reload).to be_present
    expect(delivery.notifiable).to be_nil
  end

  it 'rejects malformed answers, browser proof and persisted snapshots', :aggregate_failures do
    answer_review('learn_again')
    expect(response).to have_http_status(:bad_request)
    post path, params: { term_id: term.id, answer: 'remember', subscription: [] }, as: :json
    expect(response).to have_http_status(:bad_request)
    post path, params: { term_id: term.id, answer: 'remember', subscription: { endpoint: 2, keys: { p256dh: 'key', auth: 'key' } } },
               as: :json
    expect(response).to have_http_status(:bad_request)

    replace_review_snapshot(RecallSnapshot.issue(source: source, term: term, channel: 'web'))
    answer_review
    expect(response).to have_http_status(:bad_request)
  end

  it 'rejects a persisted push snapshot for a different card' do
    other_card = source.terms.create!(phrase: 'shore')
    replace_review_snapshot(fresh_snapshot_for_same_presentation(other_card))

    answer_review

    expect(response).to have_http_status(:bad_request)
  end

  def create_review(_slot_at = nil)
    snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'push')
    Struct.new(:snapshot, :presentation_id).new(snapshot, RecallSnapshot.read(snapshot).presentation_id)
  end

  def record_delivery(device, scheduled_review: review)
    device.push_notification_deliveries.create!(
      user: owner, notifiable: term, status: 'sent', notification_type: 'term_review',
      title: 'Review', body: term.phrase, url: '/terms', sent_at: Time.current,
      metadata: { snapshot: scheduled_review.snapshot, presentation_id: scheduled_review.presentation_id }
    )
  end

  def replace_review_snapshot(snapshot)
    delivery = subscription.push_notification_deliveries.sole
    delivery.update!(metadata: delivery.metadata.merge('snapshot' => snapshot))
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
