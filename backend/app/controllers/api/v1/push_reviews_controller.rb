# frozen_string_literal: true

class Api::V1::PushReviewsController < ApplicationController
  rescue_from RecordRecall::Invalid, with: :render_invalid
  rescue_from RecordRecall::Stale, with: :render_stale

  def create
    no_store
    presentation_id = params[:presentation_id]
    term_id = Integer(params[:term_id].to_s, 10, exception: false)
    answer = params[:answer]
    unless RecallSnapshot.valid_action_id?(presentation_id) && term_id&.positive? &&
           RecordRecall::ANSWERS.fetch('push').include?(answer)
      return head :bad_request
    end

    proof = browser_proof
    review = ScheduledTermPush.find_by!(user_id: current_user.id, presentation_id: presentation_id, term_id: term_id)
    source_id = current_user.terms.find(term_id).source_id
    source = current_user.sources.find(source_id)
    result = source.with_learning_lock do
      term = source.terms.find(term_id)
      record_answer(review, source, term, proof, answer)
    end
    render json: result
  end

  private

  def browser_proof
    proof = params.expect(subscription: [:endpoint, keys: %i[p256dh auth]])
    keys = proof.expect(keys: %i[p256dh auth])
    unless [proof.expect(:endpoint), keys.expect(:p256dh), keys.expect(:auth)].all?(String)
      raise ActionController::BadRequest
    end

    proof
  end

  def record_answer(review, source, term, proof, answer)
    snapshot = RecallSnapshot.read(review.snapshot)
    unless snapshot&.channel == 'push' && snapshot.presentation_id == review.presentation_id
      raise RecordRecall::Invalid, 'Invalid push review.'
    end

    subscription = current_user.push_subscriptions.find_by!(endpoint: proof[:endpoint])
    subscription.with_lock do
      verify_device!(review, subscription, proof)
      unless snapshot.current?(source, term)
        raise RecordRecall::Stale, 'Your card or learning cycle changed. Reload to continue.'
      end

      send_feedback = answer == 'forgot' && term.meaning.present? &&
        !source.learning_actions.exists?(action_id: review.presentation_id)
      result = RecordRecall.new(
        user: current_user, source: source, term_id: term.id, snapshot: review.snapshot, action_id: nil, answer: answer
      ).call
      PushRecallFeedbackJob.perform_later(review.id, subscription.id, subscription.review_revision) if send_feedback
      result
    end
  end

  def verify_device!(review, subscription, proof)
    unless subscription.user_id == current_user.id && subscription.enabled? && subscription.matches_browser_keys?(proof[:keys])
      raise ActiveRecord::RecordNotFound
    end

    deliveries = review.devices.where.not(sent_at: nil)
    # NOTE: Cookies issued before the rollout have no per-session sign-in time.
    signed_in_at = session[:push_review_signed_in_at]
    deliveries = deliveries.where('sent_at > ?', Time.iso8601(signed_in_at)) if signed_in_at
    deliveries.find_by!(
      push_subscription_id: subscription.id, review_revision: subscription.review_revision
    )
  end

  def render_invalid(error)
    render json: { errors: [error.message] }, status: :bad_request
  end

  def render_stale(error)
    render json: { errors: [error.message] }, status: :conflict
  end
end
