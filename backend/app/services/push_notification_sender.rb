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

  def call(title:, body:, url:, tag: nil, notifiable: nil, actions: nil, notification_type: 'test', metadata: {})
    term = notifiable if notifiable.is_a?(Term)
    details = { title:, body:, url:, notifiable:, notification_type:, metadata: }
    error = nil
    subscription.with_lock do
      return unless subscription.enabled?
      return if term && term.source&.user_id != subscription.user_id

      begin
        deliver(details, tag: tag, term: term, actions: actions)
      rescue *DELIVERY_ERRORS => e
        record_failure(details, error: e)
        error = e
      end
    end

    raise DeliveryError, error.message if error

    true
  end

  private

  attr_reader :subscription

  def deliver(details, tag:, term:, actions:)
    WebPushEndpoint.validate!(subscription.endpoint)
    response = WebPush.payload_send(
      message: payload(**details.slice(:title, :body, :url), tag: tag, term: term, actions: actions),
      endpoint: subscription.endpoint,
      p256dh: subscription.p256dh,
      auth: subscription.auth,
      vapid: WebPushConfig.vapid,
      open_timeout: 5,
      read_timeout: 10,
      ssl_timeout: 5,
      ttl: 60 * 60
    )

    response_code = response.code.to_s.presence if response.respond_to?(:code)
    record_delivery(details, status: 'sent', response_code: response_code)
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

  def record_failure(details, error:)
    response_code = error.response&.code.to_s.presence if error.respond_to?(:response)
    record_delivery(
      details,
      status: 'failed',
      response_code: response_code,
      error_message: error.message
    )
  end

  def record_delivery(details, status:, response_code: nil, error_message: nil)
    subscription.push_notification_deliveries.create!(
      user: subscription.user,
      **details.except(:metadata),
      status: status,
      metadata: details.fetch(:metadata).merge({ response_code: response_code, error_message: error_message }.compact),
      sent_at: Time.current
    )
  end
end
