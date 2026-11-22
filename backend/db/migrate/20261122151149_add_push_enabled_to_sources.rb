# frozen_string_literal: true

class AddPushEnabledToSources < ActiveRecord::Migration[8.1]
  def change
    # NOTE: Preserve scheduled delivery for existing sources and require new sources to opt in.
    add_column :sources, :push_enabled, :boolean, default: true, null: false
    change_column_default :sources, :push_enabled, from: true, to: false
  end
end
