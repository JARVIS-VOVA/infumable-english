# frozen_string_literal: true

class PushNotificationSender
  class DeliveryError < StandardError; end

  DELIVERY_ERRORS = [
    WebPush::ResponseError, WebPushEndpoint::InvalidEndpoint, Timeout::Error,
    SocketError, IOError, SystemCallError, OpenSSL::OpenSSLError, ArgumentError
  ].freeze

  def initialize(subscription)
    @subscription = subscription
  end

  def call(title:, body:, url:, tag: nil, term: nil, actions: nil)
    error = nil
    subscription.with_lock do
      return unless subscription.enabled?
      return if term && term.source&.user_id != subscription.user_id

      begin
        deliver(title: title, body: body, url: url, tag: tag, term: term, actions: actions)
      rescue *DELIVERY_ERRORS => e
        record_failure(title: title, body: body, url: url, term: term, error: e)
        error = e
      end
    end

    raise DeliveryError, error.message if error

    true
  end

  private

  attr_reader :subscription

  def deliver(title:, body:, url:, tag:, term:, actions:)
    WebPushEndpoint.validate!(subscription.endpoint)
    WebPush.payload_send(
      message: payload(title: title, body: body, url: url, tag: tag, term: term, actions: actions),
      endpoint: subscription.endpoint,
      p256dh: subscription.p256dh,
      auth: subscription.auth,
      vapid: WebPushConfig.vapid,
      open_timeout: 5,
      read_timeout: 10,
      ssl_timeout: 5,
      ttl: 60 * 60
    )

    record_delivery(status: 'sent', title: title, body: body, url: url, term: term)
    subscription.record_delivery_success!
  end

  def payload(title:, body:, url:, tag:, term:, actions:)
    {
      title: title,
      body: body,
      url: url,
      term_id: term&.id,
      tag: tag,
      actions: actions,
      icon: '/logo192.png',
      badge: '/logo192.png'
    }.compact.to_json
  end

  def record_failure(title:, body:, url:, term:, error:)
    response_code = error.response&.code.to_s.presence if error.respond_to?(:response)
    subscription.record_delivery_failure!(error_message: error.message)
    record_delivery(
      status: 'failed',
      title: title,
      body: body,
      url: url,
      term: term,
      response_code: response_code,
      error_message: error.message
    )
  end

  def record_delivery(status:, title:, body:, url:, term:, response_code: nil, error_message: nil)
    subscription.push_notification_deliveries.create!(
      user: subscription.user,
      term: term,
      status: status,
      title: title,
      body: body,
      url: url,
      response_code: response_code,
      error_message: error_message,
      sent_at: Time.current
    )
  end
end
