# frozen_string_literal: true

class RemoveLearntFromTerms < ActiveRecord::Migration[8.1]
  def up
    remove_column :terms, :learnt
  end

  def down
    add_column :terms, :learnt, :boolean, default: false, null: false
    execute 'UPDATE terms SET learnt = TRUE WHERE learnt_at IS NOT NULL'
    add_index :terms, :learnt
  end
end
