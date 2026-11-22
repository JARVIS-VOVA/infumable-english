# frozen_string_literal: true

class Api::V1::TermsController < ApplicationController
  PRACTICE_BATCH_SIZE = 20

  def index
    no_store
    terms_scope = TermsQuery.new(current_user: current_user, options: query_options).call
    terms, pagination_meta = paginate(terms_scope.with_observed_frequency)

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
      return head :bad_request unless boundary

      boundary = [0, *boundary] if boundary.size == 3
      scope = scope.where("(#{Term::FREQUENCY_KNOWN}, #{Term::FREQUENCY_RANK}, terms.created_at, terms.id) < (?, ?, ?, ?)",
                          *boundary)
    end

    terms = scope.with_observed_frequency.limit(PRACTICE_BATCH_SIZE + 1).to_a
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

  def update
    term = current_user.terms.find(params[:id])
    term_params = params.require(:term)
    if term_params.key?(:source_id) && term_params[:source_id].to_s != term.source_id.to_s
      return render json: { errors: ['Source cannot be changed after creation'] }, status: :unprocessable_content
    end

    expected = params[:expected_content]
    return head :bad_request if params.key?(:expected_content) && !valid_expected_content?(expected)

    version = params[:expected_content_version]
    return head :bad_request if params.key?(:expected_content_version) && !valid_content_version?(version)

    expected_content = [expected[:phrase], expected[:meaning]] if expected
    updates = term_params.except(:source_id, :learnt).permit(:phrase, :meaning)
    if term_params.key?(:learnt) && updates.empty?
      return render json: { errors: ['Submit an explicit recall action to update progress.'] }, status: :unprocessable_content
    end
    if term.update_card(updates, expected_content: expected_content, expected_content_version: version)
      return render json: TermBlueprint.render_as_hash(term), status: :accepted
    end

    render_card_errors(term)
  end

  def destroy
    term = current_user.terms.find(params[:id])
    version = params[:expected_content_version]
    return head :bad_request if params.key?(:expected_content_version) && !valid_content_version?(version)

    destroyed = current_user.sources.find(term.source_id).with_learning_lock do
      term.reload(lock: true) if version
      if version && term.content_version != version
        term.errors.add(:base, :stale_content, message: Term::STALE_CONTENT_MESSAGE)
        next false
      end

      term.destroy
    end
    return head :ok if destroyed

    render_card_errors(term)
  end

  private

  def render_card_errors(term)
    status = term.errors.of_kind?(:base, :stale_content) ? :conflict : :unprocessable_content
    render json: { errors: term.errors.full_messages }, status: status
  end

  def valid_content_version?(version)
    version.is_a?(Integer) && version >= 0
  end

  def import_rows
    rows = request.request_parameters['terms']
    return rows unless request.content_mime_type == Mime[:json] && rows.is_a?(Array)

    # NOTE: Rails removes null array entries when parsing request parameters.
    JSON.parse(request.raw_post)['terms']
  end

  def valid_expected_content?(expected)
    expected.is_a?(ActionController::Parameters) && %i[phrase meaning].all? do |field|
      expected.key?(field) && (expected[field].nil? || expected[field].is_a?(String))
    end
  end

  def practice_cursor
    Rails.application.message_verifier(:practice_terms)
  end

  def encode_practice_cursor(term, source_id)
    frequency = term.observed_frequency
    boundary = [frequency ? 1 : 0, frequency || term.priority, term.created_at.iso8601(6), term.id]
    practice_cursor.generate(boundary, purpose: source_id.to_s)
  end

  def create_manual_term
    row = params.require(:term).permit(:phrase, :meaning, :source_id)
    source = current_user.sources.find_by(id: row[:source_id].to_i)
    return head :forbidden unless source
    if row[:phrase].blank? && row[:meaning].blank?
      return render json: { errors: ['At least one non-empty row is required'] }, status: :unprocessable_content
    end

    term = source.with_learning_lock do
      source.add_card!({ phrase: row[:phrase], meaning: row[:meaning] })
    end
    render json: TermBlueprint.render_as_hash([term]), status: :created
  end

  def query_options
    options = params.permit(:user_id, :source_id)
    options[:learnt] = params[:learnt] if params.key?(:learnt)
    options
  end
end
