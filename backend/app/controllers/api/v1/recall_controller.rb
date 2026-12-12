# frozen_string_literal: true

class Api::V1::RecallController < ApplicationController
  before_action :no_store
  before_action :find_owned_source
  rescue_from RecordRecall::Invalid, with: :render_invalid

  def practice
    presentation = @source.with_learning_lock do
      queue = PracticeQueue.new(@source.terms)
      term = practice_card(queue)
      working_set = queue.working_set

      answered_card = answered_card_in_current_context
      {
        card: term && TermBlueprint.render_as_hash(term),
        snapshot: term && RecallSnapshot.issue(source: @source, term: term, channel: 'web'),
        working_set: working_set.map do |card|
          {
            card: TermBlueprint.render_as_hash(card),
            snapshot: RecallSnapshot.issue(source: @source, term: card, channel: 'web')
          }
        end,
        answered_snapshot_current: answered_card.present?,
        answered_card_learnt: answered_card&.learnt? || false,
        progress: SourceLearningProgress.for(@source)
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
    card = unfinished_presentation
    card && queue.can_resume?(card) ? card : queue.next_card
  end

  def unfinished_presentation
    return unless params.key?(:previous_snapshot)

    snapshot = RecallSnapshot.read(params[:previous_snapshot])
    unless snapshot&.channel == 'web' && snapshot.matches?(current_user, @source, snapshot.term_id)
      raise RecordRecall::Invalid, 'Invalid practice presentation.'
    end

    @source.terms.find_by(id: snapshot.term_id)
  end

  def answered_card_in_current_context
    snapshot = RecallSnapshot.read(params[:answered_snapshot])
    return unless snapshot&.channel == 'web' && snapshot.matches?(current_user, @source, snapshot.term_id)

    @source.terms.find_by(id: snapshot.term_id)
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
end
