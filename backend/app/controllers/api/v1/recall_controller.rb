# frozen_string_literal: true

class Api::V1::RecallController < ApplicationController
  before_action :no_store
  before_action :find_owned_source
  rescue_from RecordRecall::Invalid, with: :render_invalid
  rescue_from RecordRecall::Stale, with: :render_stale

  def practice
    presentation = @source.with_learning_lock do
      at = Time.current
      queue = PracticeQueue.new(@source, at: at)
      term, preview = practice_card(queue)
      if term && !preview && term.next_review_at.nil?
        RecallRules.new(term).introduce(term, at: at)
        term.save!
      end

      answered_card = answered_card_in_current_context
      {
        card: term && TermBlueprint.render_as_hash(term),
        snapshot: !preview && term ? RecallSnapshot.issue(source: @source, term: term, channel: 'web') : nil,
        learning_epoch: @source.learning_epoch,
        answered_snapshot_current: answered_card.present?,
        answered_card_learnt: answered_card&.learnt? || false,
        progress: SourceLearningProgress.for(@source, current_user)
      }
    end

    render json: presentation
  end

  def answer
    term_id = Integer(params[:term_id], 10, exception: false)
    return head :bad_request unless term_id&.positive?

    snapshot = RecallSnapshot.read(params[:snapshot])
    return head :bad_request unless snapshot && %w[web dictionary].include?(snapshot.channel)

    record(term_id, params[:answer])
  end

  def reset
    record(nil, 'reset')
  end

  private

  def find_owned_source
    source_id = Integer(params[:id], 10, exception: false)
    return head :bad_request unless source_id&.positive?

    @source = current_user.sources.find(source_id)
  end

  def practice_card(queue)
    snapshot, card = unfinished_presentation
    return [card, false] if card && queue.can_resume?(card)
    if card&.automatic_translation? && card.meaning.present? && snapshot.earlier_untranslated_version?(card)
      return [card, true]
    end

    [queue.next_card, false]
  end

  def unfinished_presentation
    return unless params.key?(:previous_snapshot)

    snapshot = RecallSnapshot.read(params[:previous_snapshot])
    unless snapshot&.channel == 'web' && snapshot.matches?(current_user, @source, snapshot.term_id)
      raise RecordRecall::Invalid, 'Invalid practice presentation.'
    end

    return if @source.learning_actions.exists?(action_id: snapshot.presentation_id)

    card = @source.terms.find_by(id: snapshot.term_id)
    [snapshot, card] if card && snapshot.same_learning_cycle?(@source, card)
  end

  def answered_card_in_current_context
    snapshot = RecallSnapshot.read(params[:answered_snapshot])
    return unless snapshot&.channel == 'web' && snapshot.matches?(current_user, @source, snapshot.term_id)

    card = @source.terms.find_by(id: snapshot.term_id)
    card if card && snapshot.current?(@source, card)
  end

  def record(term_id, answer)
    result = RecordRecall.new(
      user: current_user, source: @source, term_id: term_id,
      snapshot: params[:snapshot], action_id: params[:action_id], answer: answer
    ).call
    render json: result
  end

  def render_invalid(error)
    render json: { errors: [error.message] }, status: :bad_request
  end

  def render_stale(error)
    render json: { errors: [error.message] }, status: :conflict
  end
end
