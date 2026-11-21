# frozen_string_literal: true

class Source < ApplicationRecord
  belongs_to :user

  has_many :terms, dependent: :destroy
  has_many :phrase_frequencies, class_name: 'SourcePhraseFrequency'
  has_many :text_inputs, class_name: 'SourceTextInput'
  has_many :learning_actions

  validates :title, presence: true
  validates :is_public, inclusion: { in: [true, false] }

  normalizes :title, with: ->(title) { title&.strip }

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

  def add_card!(attributes, known_pairs: nil)
    card = terms.build(attributes)
    RecallMatches.inherit(card, user, known_pairs: known_pairs)
    card.save!
    card
  end

  private

  def copy_dictionary_to(new_user)
    cards = terms.order(:id).pluck(:phrase, :meaning, :priority, :normalized_phrase)
    keys = cards.filter_map { |phrase, meaning| Term.phrase_key(phrase) if meaning.present? }.uniq
    learnt_pairs = RecallMatches.learnt_pairs(new_user, keys)
    copied_source = new_user.sources.create!(title: title, target_language: target_language, is_public: false)
    copy_frequencies_to(copied_source, cards.filter_map(&:fourth).uniq)

    cards.each do |phrase, meaning, priority|
      copied_source.add_card!({ phrase: phrase, meaning: meaning, priority: priority }, known_pairs: learnt_pairs)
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
