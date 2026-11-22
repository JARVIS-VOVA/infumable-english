# frozen_string_literal: true

class Term < ApplicationRecord
  STALE_CONTENT_MESSAGE = 'This card changed. Reload it to continue.'
  FREQUENCY_KNOWN = '(CASE WHEN source_phrase_frequencies.occurrences IS NULL THEN 0 ELSE 1 END)'
  FREQUENCY_RANK = 'COALESCE(source_phrase_frequencies.occurrences, terms.priority)'

  belongs_to :source

  normalizes :phrase, :meaning, with: ->(value) { value&.strip.presence }

  validates :priority, numericality: { only_integer: true, greater_than: 0 }
  validate :phrase_or_meaning_present
  validate :edited_content_is_unique, on: :update, if: :content_changed?

  before_update :record_content_change, if: :content_changed?
  before_save :update_phrase_metadata, if: :will_save_change_to_phrase?
  before_save :record_learnt_revision

  scope :join_phrase_frequencies, lambda {
    joins(<<~SQL.squish)
      LEFT JOIN source_phrase_frequencies
        ON source_phrase_frequencies.source_id = terms.source_id
        AND source_phrase_frequencies.phrase_key = terms.normalized_phrase
    SQL
  }
  scope :with_observed_frequency, lambda {
    join_phrase_frequencies.select('terms.*', 'source_phrase_frequencies.occurrences AS observed_frequency')
  }
  scope :by_frequency, -> { join_phrase_frequencies.order(Arel.sql("#{FREQUENCY_KNOWN} DESC, #{FREQUENCY_RANK} DESC")) }
  scope :in_source_order, -> { by_frequency.order(phrase: :asc, id: :asc) }
  scope :in_review_order, -> { by_frequency.order(created_at: :desc, id: :desc) }
  scope :in_observed_frequency_order, lambda {
    join_phrase_frequencies.order(Arel.sql('source_phrase_frequencies.occurrences DESC NULLS LAST'), :phrase, :id)
  }
  scope :legacy_phrases, -> { where(normalized_phrase: nil).where.not(phrase: nil) }
  scope :matching_phrase_keys, ->(keys) { where(normalized_phrase: keys).or(legacy_phrases) }
  scope :with_learnt_status, ->(learnt) { learnt ? where.not(learnt_at: nil) : where(learnt_at: nil) }

  def self.phrase_key(phrase)
    value = normalize_value_for(:phrase, phrase)
    VocabularyWords.key(value) if value
  end

  def self.meaning_key(meaning)
    normalize_value_for(:meaning, meaning)&.unicode_normalize
  end

  def self.pair_key(phrase, meaning)
    [phrase_key(phrase), meaning_key(meaning)]
  end

  def observed_frequency
    return self[:observed_frequency] if has_attribute?(:observed_frequency)
    return if normalized_phrase.nil?

    SourcePhraseFrequency.where(source_id: source_id, phrase_key: normalized_phrase).pick(:occurrences)
  end

  def learnt?
    learnt_at.present?
  end
  alias_method :learnt, :learnt?

  # NOTE: Rails does not refresh the stored review kind after updating an existing card.
  def next_review_kind
    return unless next_review_at

    learnt? ? 'long' : 'short'
  end

  def update_card(attributes, expected_content: nil, expected_content_version: nil)
    return save_manual_content(attributes) unless source

    source.with_learning_lock do
      reload(lock: true)
      if stale_content?(expected_content, expected_content_version)
        errors.add(:base, :stale_content, message: STALE_CONTENT_MESSAGE)
        next false
      end

      save_manual_content(attributes)
    end
  end

  private

  def save_manual_content(attributes)
    assign_attributes(attributes)
    if automatic_translation? && self.class.meaning_key(meaning) != self.class.meaning_key(meaning_in_database)
      self.automatic_translation = false
    end
    save
  end

  def stale_content?(expected_content, expected_content_version)
    return true if expected_content_version && content_version != expected_content_version

    expected_content && self.class.pair_key(phrase, meaning) != self.class.pair_key(*expected_content)
  end

  def content_changed?
    return false unless will_save_change_to_phrase? || will_save_change_to_meaning?

    self.class.pair_key(phrase, meaning) != self.class.pair_key(phrase_in_database, meaning_in_database)
  end

  def update_phrase_metadata
    self.normalized_phrase = self.class.phrase_key(phrase)
    return unless persisted? && normalized_phrase != self.class.phrase_key(phrase_in_database)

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

  def record_content_change
    self.content_version += 1
    assign_attributes(RecallRules::RESET_ATTRIBUTES)
  end

  def record_learnt_revision
    self.learnt_revision += 1 if learnt? && learnt_at_in_database.nil?
  end

  def phrase_or_meaning_present
    return if phrase.present? || meaning.present?

    errors.add(:base, 'Phrase or meaning must be present')
  end
end
