# frozen_string_literal: true

class TextImportFrequencies
  class InexactTotal < StandardError; end

  MAX_SAFE_INTEGER = (2**53) - 1
  WORD_KEY = /\A#{VocabularyWords::WORD}\z/
  UNKNOWN_CHARACTER = /[\p{Cn}&&[^\p{Noncharacter_Code_Point}]]/

  def self.parse!(entries)
    unless entries.is_a?(Array) && entries.any?
      raise ActionController::BadRequest, 'Send at least one word count.'
    end

    counts = entries.each_with_object({}) do |entry, frequencies|
      key, count = entry.values_at('key', 'occurrences') if entry.is_a?(Hash) && entry.size == 2
      unless count.is_a?(Integer) && count.between?(1, MAX_SAFE_INTEGER) &&
          valid_candidate?(key) && !frequencies.key?(key)
        raise ActionController::BadRequest, 'Provide an exact positive integer count for each distinct normalized word.'
      end

      frequencies[key] = count
    end

    # NOTE: Only server-recognized letters and marks may become cards or stored frequencies.
    counts.select! { |key, _count| key.match?(WORD_KEY) }
    raise ActionController::BadRequest, 'No words recognized by the server were found.' if counts.empty?

    counts
  end

  def self.totals_for!(source, counts)
    counts.keys.each_slice(1_000).each_with_object({}) do |keys, totals|
      current = source.phrase_frequencies.where(phrase_key: keys).pluck(:phrase_key, :occurrences).to_h
      keys.each do |key|
        total = current.fetch(key, 0) + counts.fetch(key)
        # NOTE: Preview and dictionary frequencies are represented by JavaScript numbers.
        if total > MAX_SAFE_INTEGER
          raise InexactTotal, 'This import would make a word frequency too large to represent exactly.'
        end

        totals[key] = total
      end
    end
  end

  def self.valid_candidate?(key)
    return false unless key.is_a?(String) && key.valid_encoding? && Term.phrase_key(key) == key
    return false if key.match?(VocabularyWords::EMOJI) || key.match?(VocabularyWords::DECORATIVE_MARK)

    # NOTE: Check the structure of newer candidates before omitting unclassified characters from the draft.
    key.match?(WORD_KEY) || key.gsub(UNKNOWN_CHARACTER, 'a').match?(WORD_KEY)
  end
  private_class_method :valid_candidate?
end
