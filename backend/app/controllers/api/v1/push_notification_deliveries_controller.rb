# frozen_string_literal: true

class Api::V1::PushNotificationDeliveriesController < ApplicationController
  def index
    deliveries_scope = current_user.push_notification_deliveries.includes(:push_subscription, :notifiable).order(sent_at: :desc)
    deliveries, pagination_meta = paginate(deliveries_scope, default_per_page: 10)

    render json: {
      data: deliveries.map { |delivery| delivery_payload(delivery) },
      meta: pagination_meta
    }, status: :ok
  end

  private

  def delivery_payload(delivery)
    term = delivery.notifiable if delivery.notifiable.is_a?(Term)
    {
      id: delivery.id,
      status: delivery.status,
      title: delivery.title,
      body: delivery.body,
      url: delivery.url,
      response_code: delivery.metadata['response_code'],
      error_message: delivery.metadata['error_message'],
      sent_at: delivery.sent_at,
      notification_type: delivery.notification_type,
      notifiable_type: delivery.notifiable_type,
      notifiable_id: delivery.notifiable_id,
      term_id: term&.id,
      term_phrase: term&.phrase,
      push_subscription_id: delivery.push_subscription_id,
      device_name: delivery.push_subscription&.device_name
    }.merge(delivery.metadata.slice('answer', 'answered_at', 'late_answer', 'late_answered_at', 'dismissed_at'))
  end
end
