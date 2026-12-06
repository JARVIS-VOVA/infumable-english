# frozen_string_literal: true

class CreateUserSettings < ActiveRecord::Migration[8.1]
  def change
    create_table :user_settings do |t|
      t.references :user, null: false, foreign_key: { on_delete: :cascade }, index: { unique: true }
      t.boolean :notifications_enabled, default: true, null: false
      t.integer :notification_allowed_start_hour, default: 9, null: false
      t.integer :notification_allowed_end_hour, default: 21, null: false
      t.integer :notification_interval_minutes, default: 60, null: false
      t.integer :learning_threshold, default: 3, null: false
      t.string :time_zone, default: 'UTC', null: false
      t.string :translation_language

      t.timestamps null: false
    end
  end
end
