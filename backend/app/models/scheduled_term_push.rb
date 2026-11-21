# frozen_string_literal: true

class ScheduledTermPush < ApplicationRecord
  belongs_to :user
  belongs_to :term, optional: true

  has_many :devices, class_name: 'ScheduledTermPushDevice'
end
