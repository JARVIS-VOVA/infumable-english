# frozen_string_literal: true

class AddDescriptionToSources < ActiveRecord::Migration[8.1]
  def change
    add_column :sources, :description, :text
  end
end
