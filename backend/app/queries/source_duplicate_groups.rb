# frozen_string_literal: true

class SourceDuplicateGroups
  def initialize(source)
    @cards = source.terms
  end

  def keys
    @cards.where.not(phrase: nil).group(:phrase).having('COUNT(*) > 1').order(:phrase).pluck(:phrase)
  end

  def for_keys(keys)
    by_phrase = @cards.where(phrase: keys).order(:id).select(:id, :phrase, :meaning, :learnt_at, :priority)
                      .group_by(&:phrase)

    keys.map do |phrase|
      group = by_phrase.fetch(phrase)
      { phrase: phrase, phrase_key: Term.phrase_key(phrase), observed_frequency: group.map(&:priority).max,
        terms: group.map { |term| term.slice(:id, :phrase, :meaning, :learnt) } }
    end
  end
end
