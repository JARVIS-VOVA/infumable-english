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

    source.with_learning_lock { self.class.apply(source, frequencies, frequencies.keys) }
  end

  class << self
    def frequencies(text)
      words = text.to_s.gsub(VocabularyWords::EMOJI, ' ').gsub(VocabularyWords::DECORATIVE_MARK, '')
      Term.phrase_key(words).to_s.scan(VocabularyWords::WORD).tally
    end

    def apply(source, frequencies, selected_keys)
      selected_keys.uniq.each_slice(1_000) do |keys|
        existing = source.terms.matching_phrase_keys(keys).order(:id).group_by { |card| Term.phrase_key(card.phrase) }
        keys.each do |key|
          count = frequencies.fetch(key)
          cards = existing.fetch(key) { [] }
          if cards.empty?
            source.terms.create!(phrase: key, priority: count)
          else
            cards.each do |card|
              priority = card.priority + count
              if priority > TextImportFrequencies::MAX_SAFE_INTEGER
                raise TextImportFrequencies::InexactTotal, 'This import would make a word priority too large.'
              end

              card.update!(priority: priority)
            end
          end
        end
      end
    end
  end
end
