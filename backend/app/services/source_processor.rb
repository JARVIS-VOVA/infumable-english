# frozen_string_literal: true

class SourceProcessor
  def initialize(text:, source_id:)
    @text = text.to_s
    @source_id = source_id
  end

  def call
    source = Source.find(@source_id)
    frequencies = self.class.frequencies(@text)
    return if frequencies.empty?

    source.with_lock { self.class.apply(source, frequencies, frequencies.keys) }
  end

  class << self
    def frequencies(text)
      words = text.to_s.gsub(VocabularyWords::EMOJI, ' ').gsub(VocabularyWords::DECORATIVE_MARK, '')
      Term.phrase_key(words).to_s.scan(VocabularyWords::WORD).tally
    end

    def display_phrase(key)
      capitalized = VocabularyWords.capitalize(key).unicode_normalize
      Term.phrase_key(capitalized) == key ? capitalized : key
    end

    def matching_keys(source, keys)
      requested_keys = keys.to_set
      indexed_keys = source.terms.where(normalized_phrase: keys).distinct.pluck(:normalized_phrase).to_set
      unindexed_word_keys(source, keys).pluck(:phrase).each do |phrase|
        key = Term.phrase_key(phrase)
        indexed_keys.add(key) if requested_keys.include?(key)
      end
      indexed_keys
    end

    def apply(source, frequencies, selected_keys)
      record_frequencies(source, frequencies)
      index_matching_legacy_phrases(source, (frequencies.keys | selected_keys).to_set)
      selected_keys.each_slice(1_000) do |keys|
        existing = source.terms.where(normalized_phrase: keys).distinct.pluck(:normalized_phrase)
        (keys - existing).uniq.each { |key| source.terms.create!(phrase: display_phrase(key)) }
      end
    end

    private

    def record_frequencies(source, frequencies)
      frequencies.each_slice(1_000) do |pairs|
        stored_ids = source.phrase_frequencies.where(phrase_key: pairs.map(&:first)).pluck(:phrase_key, :id).to_h
        rows = pairs.map { |key, count| { id: stored_ids[key], phrase_key: key, occurrences: count } }
        existing, new_rows = rows.partition { |row| row[:id] }
        source.phrase_frequencies.insert_all!(new_rows.map { |row| row.except(:id) }) if new_rows.any?
        next if existing.empty?

        source.phrase_frequencies.upsert_all(
          existing,
          unique_by: :id,
          on_duplicate: Arel.sql('occurrences = source_phrase_frequencies.occurrences + EXCLUDED.occurrences')
        )
      end
    end

    def index_matching_legacy_phrases(source, keys)
      return if keys.empty?

      unindexed_word_keys(source, keys).in_batches do |batch|
        batch.pluck(:id, :phrase).group_by { |_id, phrase| Term.phrase_key(phrase) }.each do |key, cards|
          next unless keys.include?(key)

          batch.where(id: cards.map(&:first)).update_all(normalized_phrase: key)
        end
      end
    end

    def unindexed_word_keys(source, keys)
      legacy = source.terms.legacy_phrases
      return legacy if keys.none? { |key| key.include?(VocabularyWords::SMALL_TJE) }

      # NOTE: Refresh a matching key written before this Cyrillic casing pair was supported.
      legacy.or(source.terms.where('strpos(normalized_phrase, ?) > 0', VocabularyWords::CAPITAL_TJE))
    end
  end
end
