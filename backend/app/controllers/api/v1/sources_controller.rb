# frozen_string_literal: true

class Api::V1::SourcesController < ApplicationController
  TERMS_PAGE_SIZE = 20

  before_action :read_source, only: %i[show terms]

  def index
    no_store
    sources_scope = current_user.sources.includes(:user).order(created_at: :desc, id: :desc)
    sources, pagination_meta = paginate(sources_scope)
    progress = SourceLearningProgress.for_sources(sources.map(&:id))

    render json: {
      data: sources.map { |source| render_owner_source(source, progress.fetch(source.id)) },
      meta: pagination_meta
    }, status: :ok
  end

  def create
    no_store
    attributes = params.expect(source: [:title, :description])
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
    scope = @source.terms.in_source_order
    search = params[:search].to_s.strip
    scope = scope.matching_search(search) if search.present?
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

    if source.with_learning_lock { source.update(attributes.permit(:title, :description)) }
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
    sources_scope = Source.with_terms_count.includes(:user).order(created_at: :desc, id: :desc)
    sources, pagination_meta = paginate(sources_scope)

    render json: {
      data: SourceBlueprint.render_as_hash(sources),
      meta: pagination_meta
    }, status: :ok
  end

  def clone
    no_store
    source = Source.find(params[:id])
    if source.user_id == current_user.id
      return render json: { errors: ['You already own this source.'] }, status: :unprocessable_content
    end

    copied_source = source.copy_to_user(current_user)

    render json: SourceBlueprint.render_as_hash(copied_source, view: :with_terms), status: :created
  end

  private

  def read_source
    no_store
    @source = Source.find(params[:id])
  end

  def source_owner?
    @source.user_id == current_user.id
  end

  def owner_source_details
    render_owner_source(@source, SourceLearningProgress.for(@source)).merge(
      reset_progress_snapshot: RecallSnapshot.issue(source: @source, channel: 'source_reset')
    )
  end

  def render_owner_source(source, progress)
    SourceBlueprint.render_as_hash(source, view: :owner, terms_count: progress.fetch(:terms_count)).merge(progress)
  end
end
