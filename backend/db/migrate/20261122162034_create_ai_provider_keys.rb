# frozen_string_literal: true

class CreateAiProviderKeys < ActiveRecord::Migration[8.1]
  def change
    create_table :ai_provider_keys do |t|
      t.references :user, null: false, foreign_key: { on_delete: :cascade }
      t.string :provider, null: false
      t.string :name, null: false
      t.string :default_model, null: false
      t.text :api_key
      t.string :connection_status
      t.datetime :last_checked_at
      t.timestamps
    end
  end
end
