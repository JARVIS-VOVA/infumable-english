# frozen_string_literal: true

class Term < ApplicationRecord
  belongs_to :source

  normalizes :phrase, with: ->(value) { Term.canonical_phrase(value) }
  normalizes :meaning, with: ->(value) { value&.strip.presence }

  validates :priority, numericality: { only_integer: true, greater_than: 0 }
  validate :phrase_or_meaning_present
  validate :edited_content_is_unique, on: :update, if: :content_changed?

  before_update :reset_learning, if: :content_changed?
  before_update :reset_phrase_priority, if: :will_save_change_to_phrase?

  scope :by_frequency, -> { order(priority: :desc) }
  scope :in_priority_added_order, -> { by_frequency.order(created_at: :desc, id: :desc) }
  scope :in_source_order, -> { in_priority_added_order }
  scope :in_review_order, -> { in_priority_added_order }
  scope :matching_phrase_keys, ->(keys) { where(phrase: (keys.is_a?(Array) ? keys : [keys]).map { |key| canonical_phrase(key) }) }
  scope :with_learnt_status, ->(learnt) { learnt ? where.not(learnt_at: nil) : where(learnt_at: nil) }
  scope :matching_search, ->(query) do
    pattern = "%#{ActiveRecord::Base.sanitize_sql_like(query.to_s)}%"
    where('terms.phrase ILIKE :pattern OR terms.meaning ILIKE :pattern', pattern: pattern)
  end

  def self.canonical_phrase(phrase)
    key = phrase_key(phrase)
    return unless key

    capitalized = VocabularyWords.capitalize(key).unicode_normalize
    phrase_key(capitalized) == key ? capitalized : key
  end

  def self.phrase_key(phrase)
    value = phrase&.strip.presence
    VocabularyWords.key(value) if value
  end

  def self.meaning_key(meaning)
    normalize_value_for(:meaning, meaning)&.unicode_normalize
  end

  def self.pair_key(phrase, meaning)
    [phrase_key(phrase), meaning_key(meaning)]
  end

  alias_attribute :observed_frequency, :priority

  def learnt?
    learnt_at.present?
  end
  alias_method :learnt, :learnt?

  def update_card(attributes)
    source.with_learning_lock do
      reload(lock: true)
      update(attributes)
    end
  end

  private

  def content_changed?
    return false unless will_save_change_to_phrase? || will_save_change_to_meaning?

    self.class.pair_key(phrase, meaning) != self.class.pair_key(phrase_in_database, meaning_in_database)
  end

  def reset_phrase_priority
    self.priority = self.class.column_defaults.fetch('priority')
  end

  def edited_content_is_unique
    return unless source

    key = self.class.pair_key(phrase, meaning)
    return if key.all?(&:nil?)

    other_cards = source.terms.matching_phrase_keys(key.first).where.not(id: id)
    duplicate = other_cards.select(:id, :phrase, :meaning).find_each.any? do |card|
      key == self.class.pair_key(card.phrase, card.meaning)
    end
    errors.add(:base, 'A card with this phrase and definition already exists in this source') if duplicate
  end

  def reset_learning
    assign_attributes(RecallRules::RESET_ATTRIBUTES)
  end

  def phrase_or_meaning_present
    return if phrase.present? || meaning.present?

    errors.add(:base, 'Phrase or meaning must be present')
  end
end
