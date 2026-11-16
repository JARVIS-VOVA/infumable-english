# frozen_string_literal: true

class Api::V1::PushNotificationDeliveriesController < ApplicationController
  def index
    deliveries_scope = current_user.push_notification_deliveries.includes(:push_subscription, :term).order(sent_at: :desc)
    deliveries, pagination_meta = paginate(deliveries_scope, default_per_page: 10)

    render json: {
      data: deliveries.map { |delivery| delivery_payload(delivery) },
      meta: pagination_meta
    }, status: :ok
  end

  private

  def delivery_payload(delivery)
    {
      id: delivery.id,
      status: delivery.status,
      title: delivery.title,
      body: delivery.body,
      url: delivery.url,
      response_code: delivery.response_code,
      error_message: delivery.error_message,
      sent_at: delivery.sent_at,
      term_id: delivery.term_id,
      term_phrase: delivery.term&.phrase,
      push_subscription_id: delivery.push_subscription_id,
      device_name: delivery.push_subscription&.device_name
    }
  end
end
