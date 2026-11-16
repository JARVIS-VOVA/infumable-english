# frozen_string_literal: true

class WebPushConfig
  class << self
    def public_key
      Rails.application.credentials.dig(:web_push, :public_key).presence
    end

    def private_key
      Rails.application.credentials.dig(:web_push, :private_key).presence
    end

    def subject
      Rails.application.credentials.dig(:web_push, :subject).presence
    end

    def vapid
      validate!

      {
        subject: subject,
        public_key: public_key,
        private_key: private_key
      }
    end

    private

    def validate!
      return if public_key.present? && private_key.present?

      raise 'Missing Web Push VAPID keys. Configure web_push.public_key and web_push.private_key in Rails credentials.'
    end
  end
end
