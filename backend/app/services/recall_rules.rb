# frozen_string_literal: true

class RecallRules
  RESET_ATTRIBUTES = { success_count: 0, learnt_at: nil, last_reviewed_at: nil }.freeze

  def initialize(user)
    @threshold = user.learning_threshold
  end

  def answer(term, remembered:, at:)
    term.last_reviewed_at = at
    if remembered
      term.success_count += 1
      term.learnt_at ||= at if term.success_count >= @threshold
    else
      term.success_count = [term.success_count - 1, 0].max
      term.learnt_at = nil
    end
  end

  def mark_learnt(term, at:)
    term.learnt_at = at
  end

  def already_know(term, at:)
    term.success_count = @threshold
    term.last_reviewed_at = at
    term.learnt_at ||= at
  end
end
