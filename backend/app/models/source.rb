# frozen_string_literal: true

class Source < ApplicationRecord
  TARGET_LANGUAGE_FORMAT = /\A[a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2}|-[0-9]{3})?\z/

  belongs_to :user

  has_many :terms, dependent: :destroy
  has_many :phrase_frequencies, class_name: 'SourcePhraseFrequency'
  has_many :text_inputs, class_name: 'SourceTextInput'
  has_many :learning_actions

  validates :title, presence: true
  validates :is_public, :push_enabled, inclusion: { in: [true, false] }
  validates :target_language, format: { with: TARGET_LANGUAGE_FORMAT,
                                        message: 'must be a language code such as uk or pt-BR' },
                              allow_nil: true, if: :validate_target_language?

  normalizes :title, with: ->(title) { title&.strip }
  before_validation :normalize_target_language, if: :validate_target_language?
  before_update :advance_settings_revision, if: :settings_changed?
  before_update :advance_target_language_revision, if: :will_save_change_to_target_language?

  scope :publicly_available, -> { where(is_public: true) }
  scope :with_terms_count, lambda {
    select('sources.*', '(SELECT COUNT(*) FROM terms WHERE terms.source_id = sources.id) AS terms_count')
  }

  def copy_to_user(new_user)
    new_user.with_learning_lock { with_lock { copy_dictionary_to(new_user) if user_id == new_user.id || is_public? } }
  end

  def with_learning_lock
    # NOTE: Exact-pair propagation can update cards across sources of one account.
    user.with_learning_lock { with_lock { yield } }
  end

  def target_language_for_translation
    language = normalized_target_language
    language if TARGET_LANGUAGE_FORMAT.match?(language)
  end

  def add_card!(attributes, known_pairs: nil)
    card = terms.build(attributes)
    RecallMatches.inherit(card, user, known_pairs: known_pairs)
    card.save!
    card
  end

  private

  def validate_target_language?
    validation_context != :dictionary_copy && will_save_change_to_target_language?
  end

  def normalize_target_language
    self.target_language = normalized_target_language
  end

  def normalized_target_language
    target_language&.strip&.downcase.presence
  end

  def settings_changed?
    will_save_change_to_title? || will_save_change_to_is_public? || will_save_change_to_target_language? ||
      will_save_change_to_push_enabled?
  end

  def advance_settings_revision
    self.settings_revision += 1
  end

  def advance_target_language_revision
    self.target_language_revision += 1
  end

  def copy_dictionary_to(new_user)
    cards = terms.order(:id).pluck(:phrase, :meaning, :priority, :normalized_phrase, :automatic_translation)
    keys = cards.filter_map { |phrase, meaning| Term.phrase_key(phrase) if meaning.present? }.uniq
    learnt_pairs = RecallMatches.learnt_pairs(new_user, keys)
    copied_source = new_user.sources.build(title: title, target_language: target_language, is_public: false)
    copied_source.save!(context: :dictionary_copy)
    copy_frequencies_to(copied_source, cards.filter_map(&:fourth).uniq)

    cards.each do |phrase, meaning, priority, _normalized_phrase, automatic_translation|
      copied_source.add_card!({ phrase: phrase, meaning: meaning, priority: priority,
                                automatic_translation: automatic_translation }, known_pairs: learnt_pairs)
    end
    copied_source
  end

  def copy_frequencies_to(copied_source, copied_phrases)
    phrase_frequencies.where(phrase_key: copied_phrases).in_batches do |batch|
      frequencies = batch.pluck(:phrase_key, :occurrences).map do |key, occurrences|
        { phrase_key: key, occurrences: occurrences }
      end
      copied_source.phrase_frequencies.insert_all!(frequencies) if frequencies.any?
    end
  end
end
