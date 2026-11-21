# frozen_string_literal: true

class CreateScheduledTermPushes < ActiveRecord::Migration[8.1]
  def change
    create_table :scheduled_term_pushes do |table|
      table.references :user, null: false, index: false, foreign_key: { on_delete: :cascade }
      table.references :term, foreign_key: { on_delete: :nullify }
      table.datetime :slot_at, null: false
      table.uuid :presentation_id, null: false
      table.text :snapshot, null: false
      table.index [:user_id, :slot_at], unique: true
      table.index :presentation_id, unique: true
    end

    create_table :scheduled_term_push_devices do |table|
      table.references :scheduled_term_push, null: false, index: false, foreign_key: { on_delete: :cascade }
      table.references :push_subscription, null: false, foreign_key: { on_delete: :cascade }
      table.bigint :review_revision, null: false
      table.datetime :sent_at
      table.index [:scheduled_term_push_id, :push_subscription_id], unique: true
    end
  end
end
