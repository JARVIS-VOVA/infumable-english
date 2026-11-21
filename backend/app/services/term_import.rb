# frozen_string_literal: true

class TermImport
  class InvalidRows < StandardError; end
  class ForbiddenSource < StandardError; end

  Row = Data.define(:source_id, :number, :phrase, :meaning, :pair_key)
  PhraseCards = Data.define(:meanings, :blank_cards)

  def initialize(user:, rows:, form_encoded: false)
    raise InvalidRows, 'Terms must be an array of row objects.' unless rows.is_a?(Array)

    @user = user
    @form_encoded = form_encoded
    @rows = rows.each_with_index.filter_map { |row, index| parse_row(row, index + 1) }
  end

  def call
    raise InvalidRows, 'At least one non-empty row is required' if @rows.empty?

    @user.with_learning_lock do
      grouped_rows = @rows.group_by(&:source_id)
      sources = @user.sources.where(id: grouped_rows.keys).order(:id).lock.index_by(&:id)
      raise ForbiddenSource unless sources.size == grouped_rows.size

      validate_phrases!
      cards = sources.transform_values do |source|
        existing_cards(source, grouped_rows.fetch(source.id))
      end
      known_pairs = RecallMatches.learnt_pairs(@user, @rows.filter_map do |row|
        row.pair_key.first if row.pair_key.last
      end.uniq)
      changed_ids = @rows.filter_map do |row|
        import_row(sources.fetch(row.source_id), row, cards.fetch(row.source_id), known_pairs)&.id
      end.uniq
      Term.with_observed_frequency.in_order_of(:id, changed_ids).to_a
    end
  end

  private

  def parse_row(row, position)
    raise InvalidRows, "Batch row #{position} must be an object." unless row.is_a?(Hash)

    row = row.stringify_keys
    raw_number = row.fetch('row_number') { position }
    number = positive_integer(raw_number, 'row_number', "batch row #{position}")
    phrase = text_value(row, 'phrase', number)
    meaning = text_value(row, 'meaning', number)
    key = Term.pair_key(phrase, meaning)
    blank = key.all?(&:nil?)
    source_id = positive_integer(row['source_id'], 'source_id', "Excel row #{number}") if row.key?('source_id') || !blank
    return if blank

    Row.new(source_id, number, phrase, meaning, key)
  end

  def text_value(row, field, number)
    value = row[field]
    return value&.delete("\0") if value.nil? || value.is_a?(String)

    raise InvalidRows, "The #{field} on Excel row #{number} must be a string or null."
  end

  def positive_integer(value, field, location)
    if @form_encoded && value.is_a?(String) && value.match?(/\A[0-9]+\z/)
      value = Integer(value, 10, exception: false)
    end
    return value if value.is_a?(Integer) && value.positive?

    raise InvalidRows, "The #{field} on #{location} must be a positive integer."
  end

  def validate_phrases!
    missing_phrases = @rows.filter_map { |row| row.number if row.pair_key.first.nil? }.uniq.sort
    return if missing_phrases.empty?

    label = missing_phrases.one? ? 'row' : 'rows'
    raise InvalidRows, "Add a word or phrase in column A on Excel #{label} #{missing_phrases.join(', ')}."
  end

  def existing_cards(source, rows)
    keys = rows.to_set { |row| row.pair_key.first }
    groups = Hash.new { |all, key| all[key] = PhraseCards.new(Set.new, []) }
    source.terms.matching_phrase_keys(keys.to_a).find_each do |card|
      phrase_key, meaning_key = Term.pair_key(card.phrase, card.meaning)
      next unless keys.include?(phrase_key)

      group = groups[phrase_key]
      group.meanings.add(meaning_key)
      group.blank_cards << card if meaning_key.nil?
    end
    groups
  end

  def import_row(source, row, groups, known_pairs)
    phrase_key, meaning_key = row.pair_key
    group = groups[phrase_key]
    return if group.meanings.include?(meaning_key)
    return if meaning_key.nil? && !group.meanings.empty?

    card = group.blank_cards.shift
    if card
      card.lock!
      card.update!(meaning: row.meaning, normalized_phrase: phrase_key)
      group.meanings.delete(nil) if group.blank_cards.empty?
    else
      card = source.add_card!({ phrase: row.phrase, meaning: row.meaning }, known_pairs: known_pairs)
      group.blank_cards << card if meaning_key.nil?
    end
    group.meanings.add(meaning_key)
    card
  end
end
