# frozen_string_literal: true

class RecallRules
  VERSION = 1
  DEFAULT_THRESHOLD = 3
  SHORT_INTERVAL = 5.minutes
  LONG_INTERVALS = [1.day, 3.days, 7.days, 30.days].freeze
  RESET_ATTRIBUTES = {
    learning_score: 0, success_count: 0, learnt: false, learnt_at: nil,
    learning_threshold: nil, rules_version: nil, spacing_step: nil,
    next_review_at: nil, last_reviewed_at: nil, last_notified_at: nil
  }.freeze

  attr_reader :threshold, :version

  def initialize(term)
    @threshold = term.learning_threshold || self.class.threshold
    @version = term.rules_version || VERSION
  end

  def self.threshold
    threshold = Integer(ENV.fetch('RECALL_SCORE_THRESHOLD') { DEFAULT_THRESHOLD })
    raise ArgumentError, 'RECALL_SCORE_THRESHOLD must be a positive integer' unless threshold.positive?

    threshold
  end

  def introduce(term, at:)
    term.assign_attributes(rule_attributes.merge(last_reviewed_at: at, next_review_at: at + SHORT_INTERVAL))
  end

  def answer(term, remembered:, at:)
    term.assign_attributes(rule_attributes.merge(last_reviewed_at: at))
    if remembered
      remember(term, at)
    else
      forget(term, at)
    end
  end

  def mark_learnt(term, at:)
    term.assign_attributes(rule_attributes.merge(
      learning_score: threshold, learnt_at: at, spacing_step: 0, next_review_at: at + LONG_INTERVALS.first
    ))
  end

  private

  def rule_attributes
    { learning_threshold: threshold, rules_version: version }
  end

  def remember(term, at)
    term.success_count += 1
    if term.learnt?
      step = [term.spacing_step.to_i + 1, LONG_INTERVALS.size - 1].min
      term.assign_attributes(spacing_step: step, next_review_at: at + LONG_INTERVALS.fetch(step))
    elsif term.learning_score + 1 >= threshold
      mark_learnt(term, at: at)
    else
      term.learning_score += 1
      term.next_review_at = at + SHORT_INTERVAL unless term.next_review_at && term.next_review_at > at
    end
  end

  def forget(term, at)
    term.assign_attributes(
      learning_score: [term.learning_score - 1, 0].max, learnt_at: nil,
      spacing_step: nil, next_review_at: at + SHORT_INTERVAL
    )
  end
end
