# frozen_string_literal: true

class Api::V1::SourcesController < ApplicationController
  TERMS_PAGE_SIZE = 10

  around_action :read_source, only: %i[show terms]

  def index
    no_store
    sources_scope = current_user.sources.with_terms_count.includes(:user).order(created_at: :desc, id: :desc)
    sources, pagination_meta = paginate(sources_scope)

    render json: {
      data: SourceBlueprint.render_as_hash(sources, view: :owner),
      meta: pagination_meta
    }, status: :ok
  end

  def create
    no_store
    attributes = params.expect(source: [:title, :is_public])
    if params[:source].key?(:text) || params[:source].key?(:files)
      return render json: { errors: ['Preview and confirm text imports before saving.'] }, status: :unprocessable_content
    end

    @source = current_user.sources.create!(attributes)
    render json: SourceBlueprint.render_as_hash(@source, view: :with_terms), status: :created
  rescue ActiveRecord::RecordInvalid => e
    render json: { errors: e.record.errors.full_messages }, status: :unprocessable_content
  end

  def show
    details = source_owner? ? owner_source_details : SourceBlueprint.render_as_hash(@source)
    render json: details, status: :ok
  end

  def terms
    scope = @source.terms.in_source_order.with_observed_frequency
    learnt = params[:learnt]
    scope = scope.with_learnt_status(learnt == 'true') if source_owner? && %w[true false].include?(learnt)

    cards, metadata = paginate(scope, default_per_page: TERMS_PAGE_SIZE, max_per_page: nil)
    blueprint = source_owner? ? TermBlueprint : PublicTermBlueprint
    options = source_owner? ? { view: :dictionary, source: @source } : {}
    render json: { data: blueprint.render_as_hash(cards, **options), meta: metadata }, status: :ok
  end

  def update
    no_store
    source = current_user.sources.find(params[:id])
    attributes = params.require(:source)
    raise ActionController::ParameterMissing, :source unless attributes.is_a?(ActionController::Parameters)

    if attributes.key?(:push_enabled) && ![true, false].include?(attributes[:push_enabled])
      return render json: { errors: ['Push enabled must be a boolean'] }, status: :unprocessable_content
    end

    target_language = attributes[:target_language]
    unless target_language.nil? || target_language.is_a?(String)
      return render json: { errors: ['Target language must be a language code or null'] },
                    status: :unprocessable_content
    end

    if source.with_learning_lock { source.update(attributes.permit(:title, :is_public, :target_language, :push_enabled)) }
      return render json: SourceBlueprint.render_as_hash(source, view: :owner), status: :accepted
    end

    render json: { errors: source.errors.full_messages }, status: :unprocessable_content
  end

  def destroy
    source = current_user.sources.find(params[:id])

    if source.with_learning_lock { source.destroy }
      return head :no_content
    end

    render json: { errors: source.errors.full_messages }, status: :unprocessable_content
  end

  def public_index
    no_store
    sources_scope = Source.publicly_available.with_terms_count.includes(:user).order(created_at: :desc, id: :desc)
    sources, pagination_meta = paginate(sources_scope)

    render json: {
      data: SourceBlueprint.render_as_hash(sources),
      meta: pagination_meta
    }, status: :ok
  end

  def clone
    no_store
    copied_source = Source.find(params[:id]).copy_to_user(current_user)
    return head :forbidden unless copied_source

    render json: SourceBlueprint.render_as_hash(copied_source, view: :with_terms), status: :created
  end

  private

  def read_source
    no_store
    @source = Source.find(params[:id])
    return yield if source_owner?

    @source.with_lock('FOR SHARE') do
      @source.is_public? ? yield : head(:forbidden)
    end
  end

  def source_owner?
    @source.user_id == current_user.id
  end

  def owner_source_details
    progress = SourceLearningProgress.for(@source, current_user)
    SourceBlueprint.render_as_hash(@source, view: :owner, terms_count: progress.fetch(:terms_count)).merge(
      progress,
      reset_progress_snapshot: RecallSnapshot.issue(source: @source, channel: 'source_reset')
    )
  end
end
