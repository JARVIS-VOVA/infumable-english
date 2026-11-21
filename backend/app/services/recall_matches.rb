# frozen_string_literal: true

class RecallMatches
  def self.learnt_pairs(user, keys, excluding_source_id: nil)
    return Set.new if keys.empty?

    scope = user.terms.with_learnt_status(true).where.not(meaning: nil)
    scope = scope.where.not(source_id: excluding_source_id) if excluding_source_id
    scope.matching_phrase_keys(keys).pluck(:phrase, :meaning)
         .filter_map { |phrase, meaning| pair(phrase, meaning) }.to_set
  end

  def self.inherit(term, user, known_pairs: nil)
    key = pair(term.phrase, term.meaning)
    return unless key

    pairs = known_pairs || learnt_pairs(user, [key.first], excluding_source_id: term.source_id)
    RecallRules.new(term).mark_learnt(term, at: Time.current) if pairs.include?(key)
  end

  def self.propagate(term, user, at:)
    key = pair(term.phrase, term.meaning)
    return unless key

    user.terms.with_learnt_status(false).where.not(source_id: term.source_id)
        .matching_phrase_keys(key.first).find_each do |card|
      next unless pair(card.phrase, card.meaning) == key

      RecallRules.new(card).mark_learnt(card, at: at)
      card.save!
    end
  end

  def self.pair(phrase, meaning)
    key = Term.pair_key(phrase, meaning)
    key if key.none?(&:nil?)
  end
  private_class_method :pair
end
