# frozen_string_literal: true

class Api::V1::SourceDuplicatesController < ApplicationController
  DUPLICATE_PAGE_SIZE = 10
  STALE_GROUP_MESSAGE = 'These cards changed. Reload duplicates to continue.'

  rescue_from ActiveRecord::RecordInvalid, ActiveRecord::RecordNotDestroyed, with: :render_invalid_card

  def index
    no_store
    source = current_user.sources.find(params[:id])
    data, metadata = source.with_lock('FOR SHARE') do
      groups = SourceDuplicateGroups.new(source)
      keys, pagination = paginate(groups.keys, default_per_page: DUPLICATE_PAGE_SIZE, max_per_page: nil)
      [groups.for_keys(keys), pagination]
    end

    render json: { data: data, meta: metadata }, status: :ok
  end

  def merge
    source = current_user.sources.find(params[:id])
    return head :bad_request unless valid_selection?

    source.with_learning_lock do
      cards = source.terms.where(id: [params[:keep_id], params[:remove_id]]).order(:id).lock
      cards_by_id = cards.index_by(&:id)
      kept = cards_by_id[params[:keep_id]]
      removed = cards_by_id[params[:remove_id]]
      next render_stale_group unless current_selection?(kept, removed)

      merge_cards(kept, removed, cards_by_id.fetch(params[:translation_id]))
      render json: TermBlueprint.render_as_hash(kept), status: :ok
    end
  end

  def destroy
    source = current_user.sources.find(params[:id])
    source.with_learning_lock do
      cards = source.terms
      term = cards.lock.find(params[:term_id])
      next render_stale_group unless still_duplicated?(term, cards)

      term.destroy!
      head :ok
    end
  end

  private

  def valid_selection?
    keep_id, remove_id, translation_id = params.values_at(:keep_id, :remove_id, :translation_id)
    return false unless [keep_id, remove_id, translation_id].all? { |id| id.is_a?(Integer) && id.positive? }
    keep_id != remove_id && [keep_id, remove_id].include?(translation_id)
  end

  def still_duplicated?(term, cards)
    key = Term.phrase_key(term.phrase)
    return false unless key

    cards.where.not(id: term.id).exists?(phrase: term.phrase)
  end

  def current_selection?(kept, removed)
    return false unless kept && removed
    key = Term.phrase_key(kept.phrase)
    key && key == Term.phrase_key(removed.phrase)
  end

  def merge_cards(kept, removed, translation)
    removed.destroy!
    kept.update!(meaning: translation.meaning) unless Term.meaning_key(kept.meaning) == Term.meaning_key(translation.meaning)
  end

  def render_stale_group
    render json: { errors: [STALE_GROUP_MESSAGE] }, status: :conflict
  end

  def render_invalid_card(error)
    render json: { errors: error.record.errors.full_messages }, status: :unprocessable_content
  end
end
