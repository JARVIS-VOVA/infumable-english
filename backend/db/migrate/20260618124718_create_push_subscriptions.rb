# frozen_string_literal: true

class CreatePushSubscriptions < ActiveRecord::Migration[8.1]
  def change
    add_column :users, :notifications_enabled, :boolean, null: false, default: true
    add_column :users, :notification_allowed_start_hour, :integer, null: false, default: 9
    add_column :users, :notification_allowed_end_hour, :integer, null: false, default: 21
    add_column :users, :notification_time_zone, :string, null: false, default: 'UTC'

    create_table :push_subscriptions do |t|
      t.references :user, null: false, foreign_key: true
      t.text :endpoint, null: false
      t.string :p256dh, null: false
      t.string :auth, null: false
      t.boolean :enabled, null: false, default: true
      t.string :device_name
      t.text :user_agent
      t.datetime :last_seen_at, null: false
      t.datetime :last_delivery_at
      t.datetime :last_successful_delivery_at
      t.datetime :last_failed_delivery_at
      t.string :last_delivery_status
      t.text :last_delivery_error
      t.integer :failure_count, null: false, default: 0

      t.timestamps
    end

    add_index :push_subscriptions, :endpoint, unique: true

    create_table :push_notification_deliveries do |t|
      t.references :user, null: false, foreign_key: true
      t.references :push_subscription, null: true, foreign_key: { on_delete: :nullify }
      t.references :term, null: true, foreign_key: { on_delete: :nullify }
      t.string :status, null: false
      t.string :title, null: false
      t.text :body, null: false
      t.string :url, null: false
      t.string :response_code
      t.text :error_message
      t.datetime :sent_at, null: false

      t.timestamps
    end

    add_index :push_notification_deliveries, %i[user_id sent_at]
    add_index :push_notification_deliveries, %i[push_subscription_id sent_at]
  end
end
