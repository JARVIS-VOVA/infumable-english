# frozen_string_literal: true

class UserBlueprint < Blueprinter::Base
  identifier :id

  fields :email, :username, :notifications_enabled, :notifications_paused, :notification_interval_hours,
         :notification_allowed_start_hour, :notification_allowed_end_hour, :notification_time_zone
end
