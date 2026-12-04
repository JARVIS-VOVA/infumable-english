# frozen_string_literal: true

class Api::V1::PushReviewsController < ApplicationController
  rescue_from RecordRecall::Invalid, with: :render_invalid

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
    source_id = current_user.terms.find(term_id).source_id
    source = current_user.sources.find(source_id)
    result = source.with_learning_lock do
      term = source.terms.find(term_id)
      record_answer(presentation_id, source, term, proof, answer)
    end
    if result == :already_answered
      return render json: { code: 'push_review_answered', errors: ['This push review has already been answered.'] },
                    status: :conflict
    end

    render json: result
  end

  def answered
    no_store
    with_answered_deliveries do |deliveries|
      render json: { presentation_ids: deliveries.distinct.pluck(Arel.sql("metadata->>'presentation_id'")) }
    end
  end

  def dismissed
    no_store
    with_answered_deliveries do |deliveries|
      deliveries.where("NOT jsonb_exists(metadata, 'dismissed_at')").find_each do |delivery|
        delivery.update!(metadata: delivery.metadata.merge('dismissed_at' => Time.current.iso8601))
      end
      head :no_content
    end
  end

  private

  def with_answered_deliveries
    request.session_options[:skip] = true
    return head :conflict if params[:expected_user_id].to_s != current_user.id.to_s

    ids = params.expect(presentation_ids: [])
    raise ActionController::BadRequest unless ids.size.between?(1, 30) && ids.all? { |id| RecallSnapshot.valid_action_id?(id) }

    proof = browser_proof
    subscription = current_user.push_subscriptions.find_by!(endpoint: proof[:endpoint])
    subscription.with_lock do
      verify_subscription!(subscription, proof, require_enabled: false)
      reviews = current_user.push_notification_deliveries.where(status: 'sent', notification_type: 'term_review')
      by_presentation = Arel.sql("metadata->>'presentation_id'")
      answered_ids = reviews.where("metadata->>'presentation_id' IN (?)", ids)
                            .where('metadata @> ?', { answered: true }.to_json).pluck(by_presentation)
      deliveries = reviews.where(push_subscription_id: subscription.id)
                          .where("metadata->>'presentation_id' IN (?)", answered_ids.uniq)
                          .where.not('metadata @> ?', { answered: true }.to_json)
                          .where.not('metadata @> ?', { revoked: true }.to_json)
      yield deliveries
    end
  end

  def browser_proof
    proof = params.expect(subscription: [:endpoint, keys: %i[p256dh auth]])
    keys = proof.expect(keys: %i[p256dh auth])
    unless [proof.expect(:endpoint), keys.expect(:p256dh), keys.expect(:auth)].all?(String)
      raise ActionController::BadRequest
    end

    proof
  end

  def record_answer(presentation_id, source, term, proof, answer)
    subscription = current_user.push_subscriptions.find_by!(endpoint: proof[:endpoint])
    subscription.with_lock do
      delivery = verified_delivery!(presentation_id, term, subscription, proof)
      token = delivery.metadata.fetch('snapshot')
      snapshot = RecallSnapshot.read(token)
      unless snapshot&.channel == 'push' && snapshot.presentation_id == presentation_id &&
             snapshot.matches?(current_user, source, term.id)
        raise RecordRecall::Invalid, 'Invalid push review.'
      end

      if answered_presentation?(presentation_id, term)
        unless delivery.metadata['answered'] || delivery.metadata['late_answer']
          delivery.update!(metadata: delivery.metadata.merge(
            'late_answer' => answer, 'late_answered_at' => Time.current.iso8601
          ))
        end
        next :already_answered
      end

      result = RecordRecall.new(
        user: current_user, source: source, term_id: term.id, snapshot: token, action_id: nil, answer: answer
      ).call
      delivery.update!(metadata: delivery.metadata.merge(
        'answered' => true, 'answer' => answer, 'answered_at' => Time.current.iso8601
      ))
      PushRecallFeedbackJob.perform_later(delivery.id) if answer == 'forgot' && term.meaning.present?
      result
    end
  end

  def answered_presentation?(presentation_id, term)
    metadata = { presentation_id: presentation_id, answered: true }
    current_user.push_notification_deliveries.where(notifiable: term, notification_type: 'term_review')
                .where('metadata @> ?', metadata.to_json).exists?
  end

  def verified_delivery!(presentation_id, term, subscription, proof)
    verify_subscription!(subscription, proof)

    deliveries = subscription.push_notification_deliveries.where(
      user: current_user, notifiable: term, status: 'sent', notification_type: 'term_review'
    )
    signed_in_at = session[:push_review_signed_in_at]
    deliveries = deliveries.where('sent_at > ?', Time.iso8601(signed_in_at)) if signed_in_at
    metadata = { presentation_id: presentation_id }
    deliveries.where('metadata @> ?', metadata.to_json)
              .where.not('metadata @> ?', { revoked: true }.to_json).take!
  end

  def verify_subscription!(subscription, proof, require_enabled: true)
    unless subscription.user_id == current_user.id && (!require_enabled || subscription.enabled?) &&
           subscription.matches_browser_keys?(proof[:keys])
      raise ActiveRecord::RecordNotFound
    end
  end

  def render_invalid(error)
    render json: { errors: [error.message] }, status: :bad_request
  end
end
