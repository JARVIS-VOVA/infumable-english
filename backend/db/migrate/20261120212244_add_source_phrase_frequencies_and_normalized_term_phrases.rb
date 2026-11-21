# frozen_string_literal: true

class AddSourcePhraseFrequenciesAndNormalizedTermPhrases < ActiveRecord::Migration[8.1]
  def up
    create_table :source_phrase_frequencies do |t|
      t.references :source, null: false, foreign_key: { on_delete: :cascade }
      t.string :phrase_key, null: false
      t.bigint :occurrences, null: false
      # NOTE: Hash exclusion compares complete keys without indexing the unbounded phrase as a btree entry.
      t.exclusion_constraint "(source_id::text || ':' || phrase_key) WITH =",
                             using: :hash, name: 'source_phrase_frequencies_unique_form'
      t.check_constraint 'occurrences > 0', name: 'source_phrase_frequencies_positive_occurrences'
    end

    add_column :terms, :normalized_phrase, :string
    add_index :terms, :normalized_phrase, using: :hash
  end

  def down
    remove_column :terms, :normalized_phrase
    drop_table :source_phrase_frequencies
  end
end
