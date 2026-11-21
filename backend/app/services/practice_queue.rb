# frozen_string_literal: true

class PracticeQueue
  WORKING_SET_SIZE = 20

  def initialize(source, at:)
    @cards = source.terms
    @started = @cards.where.not(next_review_at: nil)
    @working_set = @started.with_learnt_status(false)
    @at = at
  end

  def next_card
    due_card || new_card || earliest(@working_set) || earliest(@started.with_learnt_status(true))
  end

  def can_resume?(card)
    card.next_review_at.present? || card.learnt? || working_set_available?
  end

  private

  def due_card
    @started.where(next_review_at: ..@at)
            .order(:next_review_at, Term.arel_table[:last_reviewed_at].asc.nulls_first, :id).first
  end

  def new_card
    return unless working_set_available?

    @cards.with_learnt_status(false).where(next_review_at: nil).join_phrase_frequencies
          .order(Arel.sql('source_phrase_frequencies.occurrences DESC NULLS LAST'), :phrase, :id).first
  end

  def working_set_available?
    @working_set.limit(WORKING_SET_SIZE).count < WORKING_SET_SIZE
  end

  def earliest(cards)
    cards.order(Term.arel_table[:last_reviewed_at].asc.nulls_first, :next_review_at, :id).first
  end
end
