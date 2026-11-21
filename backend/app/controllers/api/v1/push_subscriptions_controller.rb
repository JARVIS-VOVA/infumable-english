# frozen_string_literal: true

class Api::V1::PushSubscriptionsController < ApplicationController
  def index
    subscriptions = current_user.push_subscriptions.order(updated_at: :desc)

    render json: { data: subscriptions.map { |subscription| subscription_payload(subscription) } }, status: :ok
  end

  def vapid_public_key
    render json: { public_key: WebPushConfig.public_key }, status: :ok
  end

  def create
    subscription = RegisterPushSubscription.call(
      user: current_user, attributes: subscription_params, user_agent: request.user_agent
    )
    session[:push_subscription_id] = subscription.id
    render json: subscription_payload(subscription), status: :created
  rescue ActiveRecord::RecordInvalid => e
    render json: { errors: e.record.errors.full_messages }, status: :unprocessable_content
  rescue RegisterPushSubscription::OwnershipMismatch => e
    render json: { errors: [e.message] }, status: :unprocessable_content
  rescue ActiveRecord::RecordNotUnique
    render json: { errors: ['Subscription changed concurrently. Please try again.'] }, status: :conflict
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
    params.require(:subscription).permit(:endpoint, keys: %i[p256dh auth])
  end

  def update_params
    params.require(:push_subscription).permit(:enabled, :device_name)
  end

  def selected_subscription
    id = params[:id].presence || params.dig(:push_subscription, :id).presence
    return current_user.push_subscriptions.enabled.find_by(id: id) if id.present?

    endpoint = params[:endpoint].presence || params.dig(:subscription, :endpoint).presence
    return current_user.push_subscriptions.enabled.find_by(endpoint: endpoint) if endpoint.present?

    current_user.push_subscriptions.enabled.order(updated_at: :desc).first
  end

  def subscription_payload(subscription)
    {
      id: subscription.id,
      endpoint: subscription.endpoint,
      enabled: subscription.enabled,
      device_name: subscription.device_name,
      browser_name: subscription.browser_name,
      platform_name: subscription.platform_name,
      last_delivery_status: subscription.last_delivery_status,
      last_delivery_error: subscription.last_delivery_error,
      last_delivery_at: subscription.last_delivery_at,
      last_successful_delivery_at: subscription.last_successful_delivery_at,
      last_failed_delivery_at: subscription.last_failed_delivery_at,
      failure_count: subscription.failure_count,
      last_seen_at: subscription.last_seen_at,
      created_at: subscription.created_at,
      updated_at: subscription.updated_at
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
