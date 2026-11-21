# frozen_string_literal: true

class AddScheduledRecallToTerms < ActiveRecord::Migration[8.1]
  def change
    add_column :sources, :learning_epoch, :bigint, default: 0, null: false

    change_table :terms, bulk: true do |table|
      table.bigint :learning_epoch, default: 0, null: false
      table.integer :learning_score, default: 0, null: false
      table.bigint :success_count, default: 0, null: false
      table.integer :learning_threshold
      table.integer :rules_version
      table.integer :spacing_step
      table.datetime :last_reviewed_at
      table.datetime :last_notified_at
      table.datetime :next_review_at
    end
    add_index :terms, [:source_id, :next_review_at, :last_reviewed_at], where: 'next_review_at IS NOT NULL',
                                                                     name: 'index_terms_on_source_review_schedule'

    create_table :learning_actions do |table|
      table.references :source, null: false, index: false, foreign_key: { on_delete: :cascade }
      table.references :term, foreign_key: { on_delete: :cascade }
      table.uuid :action_id, null: false
      table.string :request_digest, null: false
      table.integer :rules_version
      table.integer :learning_threshold
      table.jsonb :result, null: false
      table.datetime :created_at, null: false
      table.index [:source_id, :action_id], unique: true
    end

    reversible do |migration|
      migration.up do
        execute <<~SQL
          UPDATE terms
          SET learnt = TRUE,
              learnt_at = COALESCE(learnt_at, updated_at),
              learning_score = 3,
              learning_threshold = 3,
              rules_version = 1,
              spacing_step = 0,
              next_review_at = CURRENT_TIMESTAMP
          WHERE learnt = TRUE OR learnt_at IS NOT NULL
        SQL
      end
    end
  end
end
