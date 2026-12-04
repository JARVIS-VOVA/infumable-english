# frozen_string_literal: true

class PushNotificationDelivery < ApplicationRecord
  STATUSES = %w[sent failed].freeze

  belongs_to :user
  belongs_to :push_subscription, optional: true
  belongs_to :notifiable, polymorphic: true, optional: true

  validates :notification_type, presence: true

  validates :status, inclusion: { in: STATUSES }
  validates :title, :body, :url, :sent_at, presence: true
end
