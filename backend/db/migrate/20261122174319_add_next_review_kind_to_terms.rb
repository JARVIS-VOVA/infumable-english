# frozen_string_literal: true

class AddNextReviewKindToTerms < ActiveRecord::Migration[8.1]
  def change
    add_column :terms, :next_review_kind, :virtual, type: :string, stored: true, as: <<~SQL.squish
      CASE
        WHEN next_review_at IS NULL THEN NULL
        WHEN learnt_at IS NULL THEN 'short'
        ELSE 'long'
      END
    SQL
  end
end
