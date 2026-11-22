# frozen_string_literal: true

class AddTargetLanguageRevisionToSources < ActiveRecord::Migration[8.1]
  def change
    add_column :sources, :target_language_revision, :bigint, default: 0, null: false
  end
end
