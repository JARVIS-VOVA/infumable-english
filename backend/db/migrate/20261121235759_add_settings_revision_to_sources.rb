# frozen_string_literal: true

class AddSettingsRevisionToSources < ActiveRecord::Migration[8.1]
  def change
    add_column :sources, :settings_revision, :bigint, default: 0, null: false
  end
end
