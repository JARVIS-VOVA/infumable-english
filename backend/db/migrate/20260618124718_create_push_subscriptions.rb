# frozen_string_literal: true

class CreatePushSubscriptions < ActiveRecord::Migration[8.1]
  def change
    create_table :push_subscriptions do |t|
      t.references :user, null: false, foreign_key: true
      t.text :endpoint, null: false, index: { unique: true }
      t.string :p256dh, null: false
      t.string :auth, null: false
      t.boolean :enabled, null: false, default: true
      t.string :device_name
      t.text :user_agent
      t.datetime :last_seen_at, null: false

      t.timestamps
    end

    create_table :push_notification_deliveries do |t|
      t.references :user, null: false, foreign_key: true, index: false
      t.references :push_subscription, null: true, foreign_key: { on_delete: :nullify }, index: false
      t.references :notifiable, polymorphic: true, null: true
      t.string :notification_type, null: false
      t.jsonb :metadata, default: {}, null: false
      t.string :status, null: false
      t.string :title, null: false
      t.text :body, null: false
      t.string :url, null: false
      t.datetime :sent_at, null: false

      t.timestamps
    end

    add_index :push_notification_deliveries, %i[user_id sent_at]
    add_index :push_notification_deliveries, %i[push_subscription_id sent_at]
  end
end
