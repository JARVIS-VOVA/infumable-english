# frozen_string_literal: true

class PracticeQueue
  WORKING_SET_SIZE = 10

  def initialize(cards)
    @cards = cards.with_learnt_status(false)
    @started = @cards.where.not(last_reviewed_at: nil)
  end

  def next_card
    new_card || @cards.where(id: active_ids).order(:last_reviewed_at, :id).first
  end

  def working_set
    active = @started.order(last_reviewed_at: :desc, id: :asc).limit(WORKING_SET_SIZE).to_a
    slots = WORKING_SET_SIZE - active.length
    new_cards = @cards.where(last_reviewed_at: nil).in_observed_frequency_order.limit(slots).to_a
    new_cards + active
  end

  def can_resume?(card)
    return false if card.learnt?

    card.last_reviewed_at.present? ? active_ids.include?(card.id) : working_set_available?
  end

  private

  def new_card
    return unless working_set_available?

    @cards.where(last_reviewed_at: nil).in_observed_frequency_order.first
  end

  def working_set_available?
    @started.limit(WORKING_SET_SIZE).count < WORKING_SET_SIZE
  end

  def active_ids
    @started.order(last_reviewed_at: :desc, id: :asc).limit(WORKING_SET_SIZE).pluck(:id)
  end
end
