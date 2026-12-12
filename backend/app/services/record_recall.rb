# frozen_string_literal: true

class RecordRecall
  class Invalid < StandardError; end

  ANSWERS = {
    'web' => %w[remember forgot].freeze,
    'push' => %w[remember forgot].freeze,
    'dictionary' => %w[remember learn_again already_know].freeze,
    'source_reset' => %w[reset].freeze
  }.freeze

  def initialize(user:, source:, term_id:, snapshot:, action_id:, answer:)
    @user, @source, @term_id, @answer = user, source, term_id, answer
    @snapshot = RecallSnapshot.read(snapshot)
    action_id_for_request = @snapshot&.presentation_id || action_id
    unless @snapshot&.matches?(user, source, term_id) && ANSWERS.fetch(@snapshot.channel).include?(answer) &&
           RecallSnapshot.valid_action_id?(action_id_for_request) && (@snapshot.presentation_id.nil? || action_id.nil?)
      raise Invalid, 'Invalid recall action.'
    end
  end

  def call
    @source.with_learning_lock do
      raise Invalid, 'Invalid recall owner.' unless @source.user_id == @user.id

      term = @source.terms.find(@term_id) if @term_id

      apply(term)
    end
  end

  private

  def apply(term)
    case @answer
    when 'reset'
      @source.terms.update_all(RecallRules::RESET_ATTRIBUTES)
      { reset: true }
    when 'learn_again'
      term.update!(RecallRules::RESET_ATTRIBUTES)
      { card: TermBlueprint.render_as_hash(term) }
    when 'already_know'
      term.success_count = @user.learning_threshold
      at = Time.current
      was_learnt = term.learnt?
      term.last_reviewed_at = at
      term.learnt_at ||= at
      term.save!
      newly_learnt = !was_learnt
      RecallMatches.propagate(term, @user, at: at) if newly_learnt
      { card: TermBlueprint.render_as_hash(term), newly_learnt: newly_learnt }
    else
      review(term)
    end
  end

  def review(term)
    at = Time.current
    was_learnt = term.learnt?
    RecallRules.new(@user).answer(term, remembered: @answer == 'remember', at: at)
    term.save!
    newly_learnt = !was_learnt && term.learnt?
    RecallMatches.propagate(term, @user, at: at) if newly_learnt

    {
      card: TermBlueprint.render_as_hash(term),
      newly_learnt: newly_learnt,
      returned_to_learning: was_learnt && !term.learnt?
    }
  end
end
