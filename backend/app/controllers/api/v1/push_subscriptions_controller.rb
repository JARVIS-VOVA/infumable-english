# frozen_string_literal: true

class Api::V1::PushSubscriptionsController < ApplicationController
  skip_after_action :record_account_activity, only: :reconcile_browser_owner

  def index
    data = recent_subscriptions(current_user.push_subscriptions).map do |subscription, delivery|
      subscription_payload(subscription, delivery)
    end

    render json: { data: data }, status: :ok
  end

  def vapid_public_key
    render json: { public_key: WebPushConfig.public_key }, status: :ok
  end

  def create
    subscription = current_user_session.with_lock do
      return head :unauthorized unless current_user_session.active_at?(Time.current)

      RegisterPushSubscription.call(user: current_user, attributes: subscription_params, user_agent: request.user_agent)
    end
    render json: subscription_payload(subscription), status: :created
  rescue ActiveRecord::RecordInvalid => e
    render json: { errors: e.record.errors.full_messages }, status: :unprocessable_content
  rescue RegisterPushSubscription::OwnershipMismatch => e
    render json: { errors: [e.message] }, status: :unprocessable_content
  rescue ActiveRecord::RecordNotUnique
    render json: { errors: ['Subscription changed concurrently. Please try again.'] }, status: :conflict
  end

  def reconcile_browser_owner
    no_store
    return head :conflict if params.expect(:expected_user_id).to_s != current_user.id.to_s

    proof = subscription_params
    current_user_session.with_lock do
      return head :unauthorized unless current_user_session.active_at?(Time.current)

      subscription = PushSubscription.lock.find_by!(endpoint: proof[:endpoint])
      raise ActiveRecord::RecordNotFound unless subscription.matches_browser_keys?(proof[:keys])

      # NOTE: Proven browser ownership lets a newly signed-in account stop the previous account's pushes here.
      subscription.disable_for_sign_out! if subscription.user_id != current_user.id
    end
    head :no_content
  end

  def update
    subscription = current_user.push_subscriptions.find(params[:id])

    updated = subscription.with_lock do
      raise ActiveRecord::RecordNotFound unless subscription.user_id == current_user.id

      subscription.update(update_params)
    end
    if updated
      return render json: subscription_payload(subscription), status: :ok
    end

    render json: { errors: subscription.errors.full_messages }, status: :unprocessable_content
  end

  def destroy
    if params[:id].present?
      current_user.push_subscriptions.find(params[:id]).destroy
      return head :ok
    end

    endpoint = params[:endpoint].presence || params.dig(:subscription, :endpoint).presence
    current_user.push_subscriptions.where(endpoint: endpoint).destroy_all if endpoint.present?

    head :ok
  end

  def test
    subscription = selected_subscription

    unless subscription
      return render json: { errors: ['No active push subscription found'] }, status: :unprocessable_content
    end

    PushNotificationSender.new(subscription).call(**test_payload)
    render json: { ok: true }, status: :ok
  rescue PushNotificationSender::DeliveryError => e
    render json: { errors: [e.message] }, status: :bad_gateway
  end

  private

  def subscription_params
    params.expect(subscription: [:endpoint, keys: %i[p256dh auth]])
  end

  def update_params
    params.require(:push_subscription).permit(:enabled, :device_name)
  end

  def selected_subscription
    id = params[:id].presence || params.dig(:push_subscription, :id).presence
    return current_user.push_subscriptions.enabled.find_by(id: id) if id.present?

    endpoint = params[:endpoint].presence || params.dig(:subscription, :endpoint).presence
    return current_user.push_subscriptions.enabled.find_by(endpoint: endpoint) if endpoint.present?

    recent_subscriptions(current_user.push_subscriptions.enabled).first&.first
  end

  def recent_subscriptions(scope)
    subscriptions = scope.to_a
    deliveries = latest_deliveries(subscriptions.map(&:id))
    subscriptions.map { |subscription| [subscription, deliveries[subscription.id]] }
                 .sort_by { |subscription, delivery| [last_activity_at(subscription, delivery), subscription.id] }
                 .reverse
  end

  def last_activity_at(subscription, delivery)
    [subscription.updated_at, delivery&.sent_at].compact.max
  end

  def latest_deliveries(subscription_ids)
    return {} if subscription_ids.empty?

    current_user.push_notification_deliveries.where(push_subscription_id: subscription_ids)
                .select('DISTINCT ON (push_subscription_id) push_subscription_id, status, metadata, sent_at')
                .order(:push_subscription_id, sent_at: :desc, id: :desc).index_by(&:push_subscription_id)
  end

  def subscription_payload(subscription, delivery = latest_deliveries([subscription.id])[subscription.id])
    {
      id: subscription.id,
      endpoint: subscription.endpoint,
      enabled: subscription.enabled,
      device_name: subscription.device_name,
      browser_name: subscription.browser_name,
      platform_name: subscription.platform_name,
      last_delivery_status: delivery&.status,
      last_delivery_error: delivery&.metadata&.fetch('error_message', nil),
      last_delivery_at: delivery&.sent_at,
      last_seen_at: subscription.last_seen_at,
      created_at: subscription.created_at,
      updated_at: last_activity_at(subscription, delivery)
    }
  end

  def test_payload
    term = random_term
    return TermNotificationPayload.for(term) if term

    {
      title: 'Infumable English',
      body: 'Push notifications are ready',
      url: '/terms',
      tag: 'push-test'
    }
  end

  def random_term
    term_id = current_user.terms.ids.sample
    term_id && current_user.terms.find(term_id)
  end
end
