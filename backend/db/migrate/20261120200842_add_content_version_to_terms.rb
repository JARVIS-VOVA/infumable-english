# frozen_string_literal: true

class AddContentVersionToTerms < ActiveRecord::Migration[8.1]
  def change
    add_column :terms, :content_version, :bigint, default: 0, null: false
  end
end
