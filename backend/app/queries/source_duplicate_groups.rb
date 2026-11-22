# frozen_string_literal: true

class SourceDuplicateGroups
  def initialize(source)
    @source = source
    @cards = source.terms
    @legacy_ids = Hash.new { |groups, key| groups[key] = [] }
    @cards.legacy_phrases.pluck(:id, :phrase).each do |id, phrase|
      key = Term.phrase_key(phrase)
      @legacy_ids[key] << id if key
    end
  end

  def keys
    indexed = @cards.where.not(normalized_phrase: nil)
    indexed_duplicates = indexed.group(:normalized_phrase).having('COUNT(*) > 1').pluck(:normalized_phrase)
    indexed_with_legacy_match = indexed.where(normalized_phrase: @legacy_ids.keys).distinct.pluck(:normalized_phrase)
    legacy_duplicates = @legacy_ids.filter_map { |key, ids| key if ids.size > 1 }

    (indexed_duplicates | indexed_with_legacy_match | legacy_duplicates).sort
  end

  def for_keys(keys)
    legacy_ids = keys.flat_map { |key| @legacy_ids.fetch(key) { [] } }
    cards = @cards.where(normalized_phrase: keys).or(@cards.where(id: legacy_ids))
    cards = cards.order(:id).select(:id, :phrase, :meaning, :normalized_phrase, :learnt_at, :content_version,
                                    :automatic_translation)
    by_key = cards.group_by do |card|
      card.normalized_phrase || Term.phrase_key(card.phrase)
    end
    frequencies = @source.phrase_frequencies.where(phrase_key: keys).pluck(:phrase_key, :occurrences).to_h

    keys.map do |key|
      group = by_key.fetch(key)
      { phrase: group.first.phrase, phrase_key: key, observed_frequency: frequencies[key],
        terms: group.map { |term| term.slice(:id, :phrase, :meaning, :learnt, :content_version, :automatic_translation) } }
    end
  end
end
