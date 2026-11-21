# frozen_string_literal: true

class AddTargetLanguageToSourcesAndLearntAtToTerms < ActiveRecord::Migration[8.1]
  def change
    add_column :sources, :target_language, :string
    add_column :terms, :learnt_at, :datetime
  end
end
