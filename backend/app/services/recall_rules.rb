# frozen_string_literal: true

class RecallRules
  # NOTE: Keep published intervals fixed. Deploy new interval versions to all web and worker processes
  # before activating them for new and reset cycles.
  CURRENT_VERSION = 1
  INTERVALS_BY_VERSION = {
    1 => { short_interval: 5.minutes, long_intervals: [1.day, 3.days, 7.days, 30.days].freeze }.freeze
  }.freeze
  DEFAULT_THRESHOLD = 3
  RESET_ATTRIBUTES = {
    learning_score: 0, success_count: 0, learnt_at: nil,
    learning_threshold: nil, rules_version: nil, spacing_step: nil,
    next_review_at: nil, last_reviewed_at: nil, last_notified_at: nil
  }.freeze

  attr_reader :threshold, :version

  def initialize(term)
    # NOTE: A missing version or threshold takes the active default at the next progress write.
    @threshold = term.learning_threshold || self.class.threshold
    @version = term.rules_version || CURRENT_VERSION
  end

  def self.threshold
    threshold = Integer(ENV.fetch('RECALL_SCORE_THRESHOLD') { DEFAULT_THRESHOLD })
    raise ArgumentError, 'RECALL_SCORE_THRESHOLD must be a positive integer' unless threshold.positive?

    threshold
  end

  def introduce(term, at:)
    term.assign_attributes(rule_attributes.merge(
      last_reviewed_at: at, next_review_at: at + intervals.fetch(:short_interval)
    ))
  end

  def answer(term, remembered:, at:)
    schedule = intervals
    term.assign_attributes(rule_attributes.merge(last_reviewed_at: at))
    if remembered
      remember(term, at, **schedule)
    else
      forget(term, at, schedule.fetch(:short_interval))
    end
  end

  def mark_learnt(term, at:)
    term.assign_attributes(rule_attributes.merge(
      learning_score: threshold, learnt_at: at, spacing_step: 0,
      next_review_at: at + intervals.fetch(:long_intervals).first
    ))
  end

  private

  def intervals
    INTERVALS_BY_VERSION.fetch(version)
  end

  def rule_attributes
    { learning_threshold: threshold, rules_version: version }
  end

  def remember(term, at, short_interval:, long_intervals:)
    term.success_count += 1
    if term.learnt?
      step = [term.spacing_step.to_i + 1, long_intervals.size - 1].min
      term.assign_attributes(spacing_step: step, next_review_at: at + long_intervals.fetch(step))
    elsif term.learning_score + 1 >= threshold
      mark_learnt(term, at: at)
    else
      term.learning_score += 1
      term.next_review_at = at + short_interval unless term.next_review_at && term.next_review_at > at
    end
  end

  def forget(term, at, short_interval)
    term.assign_attributes(
      learning_score: [term.learning_score - 1, 0].max, learnt_at: nil,
      spacing_step: nil, next_review_at: at + short_interval
    )
  end
end
