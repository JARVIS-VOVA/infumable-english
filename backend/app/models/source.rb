# frozen_string_literal: true

class Source < ApplicationRecord
  belongs_to :user

  has_many :terms, dependent: :destroy

  validates :title, presence: true

  normalizes :title, with: ->(title) { title&.strip }
  normalizes :description, with: ->(description) { description&.strip.presence }

  scope :with_terms_count, lambda {
    select('sources.*', '(SELECT COUNT(*) FROM terms WHERE terms.source_id = sources.id) AS terms_count')
  }

  def copy_to_user(new_user)
    new_user.with_learning_lock { with_lock { copy_dictionary_to(new_user) } }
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
    cards = terms.order(:id).pluck(:phrase, :meaning, :priority)
    keys = cards.filter_map { |phrase, meaning| Term.phrase_key(phrase) if meaning.present? }.uniq
    learnt_pairs = RecallMatches.learnt_pairs(new_user, keys)
    copied_source = new_user.sources.create!(title: title, description: description)

    cards.each do |phrase, meaning, priority|
      copied_source.add_card!({ phrase: phrase, meaning: meaning, priority: priority }, known_pairs: learnt_pairs)
    end
    copied_source
  end
end
