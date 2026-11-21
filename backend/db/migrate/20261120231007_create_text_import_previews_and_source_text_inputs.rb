# frozen_string_literal: true

class CreateTextImportPreviewsAndSourceTextInputs < ActiveRecord::Migration[8.1]
  def change
    create_table :text_import_previews, id: :uuid do |t|
      t.references :user, null: false, foreign_key: { on_delete: :cascade }
      t.references :source, foreign_key: { on_delete: :cascade }
      t.jsonb :source_attributes
      t.jsonb :inputs, null: false, default: {}
      t.datetime :confirmed_at
      t.datetime :created_at, null: false
    end

    create_table :source_text_inputs do |t|
      t.references :source, null: false, foreign_key: { on_delete: :cascade }, index: false
      t.string :fingerprint, null: false
      t.jsonb :frequencies, null: false

      t.index [:source_id, :fingerprint], unique: true
    end
  end
end
