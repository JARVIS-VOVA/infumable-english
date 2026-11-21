# frozen_string_literal: true

class AddLearntRevisionToTerms < ActiveRecord::Migration[8.1]
  def change
    add_column :terms, :learnt_revision, :bigint, default: 0, null: false
  end
end
