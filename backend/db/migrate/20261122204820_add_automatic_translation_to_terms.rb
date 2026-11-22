# frozen_string_literal: true

class AddAutomaticTranslationToTerms < ActiveRecord::Migration[8.1]
  def change
    add_column :terms, :automatic_translation, :boolean, default: false, null: false
  end
end
