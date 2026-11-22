# frozen_string_literal: true

class ScheduledTermPushQueue
  def initialize(source, at:)
    @cards = source.terms
    @at = at
  end

  def next_card
    due_card || new_card || extra_practice_card
  end

  private

  def due_card
    @cards.where(next_review_at: ..@at)
          .where('last_notified_at IS NULL OR last_notified_at < next_review_at')
          .order(:next_review_at, Term.arel_table[:last_reviewed_at].asc.nulls_first, :id).first
  end

  def new_card
    @cards.where(learnt_at: nil, next_review_at: nil, last_reviewed_at: nil, last_notified_at: nil)
          .in_observed_frequency_order.first
  end

  def extra_practice_card
    scope = @cards.with_learnt_status(false)
    scope = @cards unless scope.exists?

    # NOTE: Exponential sampling keeps memory usage independent of card weights.
    term_id = scope.join_phrase_frequencies.pluck(Term.arel_table[:id], Arel.sql(Term::FREQUENCY_RANK)).min_by do |_id, weight|
      -Math.log(1.0 - rand) / [weight.to_i, 1].max
    end&.first

    scope.find_by(id: term_id) if term_id
  end
end
