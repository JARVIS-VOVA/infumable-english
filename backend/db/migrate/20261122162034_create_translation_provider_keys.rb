# frozen_string_literal: true

class CreateTranslationProviderKeys < ActiveRecord::Migration[8.1]
  def change
    create_table :translation_provider_keys do |t|
      t.references :user, null: false, index: false, foreign_key: { on_delete: :cascade }
      t.string :provider, null: false
      t.text :api_key, null: false
      t.timestamps

      t.index %i[user_id provider], unique: true
    end
  end
end
