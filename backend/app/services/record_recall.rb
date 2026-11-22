# frozen_string_literal: true

class RecordRecall
  class Invalid < StandardError; end
  class Stale < StandardError; end

  ANSWERS = {
    'web' => %w[remember forgot].freeze,
    'push' => %w[remember forgot].freeze,
    'dictionary' => %w[remember learn_again].freeze,
    'source_reset' => %w[reset].freeze
  }.freeze

  def initialize(user:, source:, term_id:, snapshot:, action_id:, answer:)
    @user, @source, @term_id, @answer = user, source, term_id, answer
    @snapshot = RecallSnapshot.read(snapshot)
    @action_id = @snapshot&.presentation_id || action_id
    unless @snapshot&.matches?(user, source, term_id) && ANSWERS.fetch(@snapshot.channel).include?(answer) &&
           RecallSnapshot.valid_action_id?(@action_id) && (@snapshot.presentation_id.nil? || action_id.nil?)
      raise Invalid, 'Invalid recall action.'
    end

    @request_digest = Digest::SHA256.hexdigest(JSON.generate([snapshot, answer]))
  end

  def call
    @source.with_learning_lock do
      raise Invalid, 'Invalid recall owner.' unless @source.user_id == @user.id

      term = @source.terms.find(@term_id) if @term_id
      previous = @source.learning_actions.find_by(action_id: @action_id)
      if previous
        unless previous.term_id == @term_id && previous.request_digest == @request_digest
          raise Stale, 'This presentation already has a different answer.'
        end

        next previous.result
      end

      raise Stale, 'Your card or learning cycle changed. Reload to continue.' unless @snapshot.current?(@source, term)

      rules = RecallRules.new(term) if term
      result = apply(term, rules)
      @source.learning_actions.create!(
        term: term, action_id: @action_id, request_digest: @request_digest, result: result,
        rules_version: rules&.version, learning_threshold: rules&.threshold
      ).result
    end
  end

  private

  def apply(term, rules)
    case @answer
    when 'reset'
      @source.update!(learning_epoch: @source.learning_epoch + 1)
      @source.terms.update_all(RecallRules::RESET_ATTRIBUTES)
      { learning_epoch: @source.learning_epoch }
    when 'learn_again'
      unless @snapshot.learnt_revision_current?(term)
        raise Stale, 'This card’s learnt state changed. Reload to continue.'
      end

      term.update!(RecallRules::RESET_ATTRIBUTES.merge(learning_epoch: term.learning_epoch + 1))
      { card: TermBlueprint.render_as_hash(term) }
    else
      review(term, rules)
    end
  end

  def review(term, rules)
    at = Time.current
    was_learnt = term.learnt?
    rules.answer(term, remembered: @answer == 'remember', at: at)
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
