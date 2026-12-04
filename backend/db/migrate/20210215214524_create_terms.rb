# frozen_string_literal: true

class CreateTerms < ActiveRecord::Migration[8.0]
  def change
    create_table :terms do |t|
      t.references :source, null: false, foreign_key: true
      t.string :phrase
      t.string :meaning
      t.bigint :priority, default: 1, null: false, index: true
      t.datetime :learnt_at
      t.bigint :success_count, default: 0, null: false
      t.datetime :last_reviewed_at

      t.timestamps

      t.index :phrase, using: :hash
    end
  end
end
