# frozen_string_literal: true

class AddNotificationSchedulePreferencesToUsers < ActiveRecord::Migration[8.1]
  def change
    add_column :users, :notification_interval_hours, :integer, default: 1, null: false
    add_column :users, :notifications_paused, :boolean, default: false, null: false
  end
end
