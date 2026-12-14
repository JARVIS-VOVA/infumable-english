# frozen_string_literal: true

class UserBlueprint < Blueprinter::Base
  identifier :id

  fields :email, :username, :notifications_enabled, :notification_interval_minutes,
         :notification_allowed_start_hour, :notification_allowed_end_hour, :time_zone, :learning_threshold, :translation_language
  field :notification_translation_enabled
end
