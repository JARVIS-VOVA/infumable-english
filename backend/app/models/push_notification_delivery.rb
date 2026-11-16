# frozen_string_literal: true

class PushNotificationDelivery < ApplicationRecord
  STATUSES = %w[sent failed].freeze

  belongs_to :user
  belongs_to :push_subscription, optional: true
  belongs_to :term, optional: true

  validates :status, inclusion: { in: STATUSES }
  validates :title, :body, :url, :sent_at, presence: true
end
