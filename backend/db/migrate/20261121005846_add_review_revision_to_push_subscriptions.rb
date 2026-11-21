# frozen_string_literal: true

class AddReviewRevisionToPushSubscriptions < ActiveRecord::Migration[8.1]
  def change
    add_column :push_subscriptions, :review_revision, :bigint, default: 0, null: false
  end
end
