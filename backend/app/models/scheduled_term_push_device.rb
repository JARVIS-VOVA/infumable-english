# frozen_string_literal: true

class ScheduledTermPushDevice < ApplicationRecord
  belongs_to :scheduled_term_push
  belongs_to :push_subscription
end
