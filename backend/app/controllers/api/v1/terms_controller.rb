# frozen_string_literal: true

class Api::V1::TermsController < ApplicationController
  PRACTICE_BATCH_SIZE = 20
  DICTIONARY_ANSWERS = %w[remember already_know learn_again].freeze

  def index
    no_store
    if params[:scope] == 'upcoming'
      terms = NotificationTermQueue.new(current_user).working_set.to_a
      return render json: {
        data: TermBlueprint.render_as_hash(terms),
        meta: { currentPage: 1, totalPages: 1, totalCount: terms.size }
      }, status: :ok
    end

    terms_scope = TermsQuery.new(current_user: current_user, options: query_options).call
    terms, pagination_meta = paginate(terms_scope)

    render json: {
      data: TermBlueprint.render_as_hash(terms),
      meta: pagination_meta
    }, status: :ok
  end

  def practice
    no_store
    source = current_user.sources.find(params.expect(:source_id))
    scope = source.terms.with_learnt_status(false).in_review_order
    if params[:cursor].present?
      boundary = practice_cursor.verified(params[:cursor].to_s, purpose: source.id.to_s)
      return head :bad_request unless boundary.is_a?(Array) && boundary.size == 3

      scope = scope.where('(terms.priority, terms.created_at, terms.id) < (?, ?, ?)', *boundary)
    end

    terms = scope.limit(PRACTICE_BATCH_SIZE + 1).to_a
    batch = terms.first(PRACTICE_BATCH_SIZE)
    next_cursor = encode_practice_cursor(batch.last, source.id) if terms.size > PRACTICE_BATCH_SIZE
    render json: { data: TermBlueprint.render_as_hash(batch), meta: { next_cursor: next_cursor } }, status: :ok
  end

  def create
    return create_manual_term unless params.key?(:terms)

    terms = TermImport.new(user: current_user, rows: import_rows, form_encoded: request.form_data?).call
    render json: TermBlueprint.render_as_hash(terms), status: :created
  rescue TermImport::ForbiddenSource
    head :forbidden
  rescue TermImport::InvalidRows => e
    render json: { errors: [e.message] }, status: :unprocessable_content
  rescue ActiveRecord::RecordInvalid => e
    render json: { errors: e.record.errors.full_messages }, status: :unprocessable_content
  end

  def show
    no_store
    term = current_user.terms.find(params[:id])
    render json: TermBlueprint.render_as_hash(term), status: :ok
  end

  def mark_learnt
    term = current_user.terms.find(params[:id])
    answer = params[:answer].presence || 'already_know'
    return head :bad_request unless DICTIONARY_ANSWERS.include?(answer)

    term.source.with_learning_lock do
      term.reload(lock: true)
      apply_dictionary_answer(term, answer)
    end
    render json: TermBlueprint.render_as_hash(term), status: :ok
  end

  def update
    term = current_user.terms.find(params[:id])
    term_params = params.require(:term)
    if term_params.key?(:source_id) && term_params[:source_id].to_s != term.source_id.to_s
      return render json: { errors: ['Source cannot be changed after creation'] }, status: :unprocessable_content
    end

    updates = term_params.except(:source_id, :learnt).permit(:phrase, :meaning)
    if term_params.key?(:learnt) && updates.empty?
      return render json: { errors: ['Submit an explicit recall action to update progress.'] }, status: :unprocessable_content
    end
    if term.update_card(updates)
      return render json: TermBlueprint.render_as_hash(term), status: :accepted
    end

    render_card_errors(term)
  end

  def destroy
    term = current_user.terms.find(params[:id])
    term.source.with_learning_lock do
      term.reload(lock: true)
      term.destroy
    end
    return head :ok if term.destroyed?

    render_card_errors(term)
  end

  private

  def apply_dictionary_answer(term, answer)
    at = Time.current
    was_learnt = term.learnt?
    rules = RecallRules.new(current_user)
    case answer
    when 'remember' then rules.answer(term, remembered: true, at: at)
    when 'already_know' then rules.already_know(term, at: at)
    when 'learn_again' then term.assign_attributes(RecallRules::RESET_ATTRIBUTES)
    end
    term.save!
    RecallMatches.propagate(term, current_user, at: at) if !was_learnt && term.learnt?
  end

  def render_card_errors(term)
    render json: { errors: term.errors.full_messages }, status: :unprocessable_content
  end

  def import_rows
    rows = request.request_parameters['terms']
    return rows unless request.content_mime_type == Mime[:json] && rows.is_a?(Array)

    # NOTE: Rails removes null array entries when parsing request parameters.
    JSON.parse(request.raw_post)['terms']
  end

  def practice_cursor
    Rails.application.message_verifier(:practice_terms)
  end

  def encode_practice_cursor(term, source_id)
    boundary = [term.priority, term.created_at.iso8601(6), term.id]
    practice_cursor.generate(boundary, purpose: source_id.to_s)
  end

  def create_manual_term
    row = params.require(:term).permit(:phrase, :meaning, :source_id, :priority)
    source = current_user.sources.find_by(id: row[:source_id].to_i)
    return head :forbidden unless source
    if row[:phrase].blank? && row[:meaning].blank?
      return render json: { errors: ['At least one non-empty row is required'] }, status: :unprocessable_content
    end

    attributes = { phrase: row[:phrase], meaning: row[:meaning] }
    attributes[:priority] = row[:priority] if row[:priority].present?
    term = source.with_learning_lock do
      source.add_card!(attributes)
    end
    render json: TermBlueprint.render_as_hash([term]), status: :created
  end

  def query_options
    options = params.permit(:user_id, :source_id, :search)
    options[:learnt] = params[:learnt] if params.key?(:learnt)
    options
  end
end
