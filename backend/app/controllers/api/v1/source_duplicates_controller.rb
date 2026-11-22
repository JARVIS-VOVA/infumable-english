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
    version = params[:expected_content_version]
    return head :bad_request unless valid_version?(version)

    source.with_learning_lock do
      cards = source.terms
      term = cards.lock.find(params[:term_id])
      next render_stale_group unless term.content_version == version && still_duplicated?(term, cards)

      term.destroy!
      head :ok
    end
  end

  private

  def valid_selection?
    keep_id, remove_id, translation_id = params.values_at(:keep_id, :remove_id, :translation_id)
    return false unless [keep_id, remove_id, translation_id].all? { |id| id.is_a?(Integer) && id.positive? }
    return false if keep_id == remove_id || ![keep_id, remove_id].include?(translation_id)

    params.values_at(:keep_content_version, :remove_content_version).all? { |version| valid_version?(version) }
  end

  def valid_version?(version)
    version.is_a?(Integer) && version >= 0
  end

  def still_duplicated?(term, cards)
    key = Term.phrase_key(term.phrase)
    return false unless key

    others = cards.where.not(id: term.id)
    others.exists?(normalized_phrase: key) || others.legacy_phrases.pluck(:phrase).any? do |phrase|
      Term.phrase_key(phrase) == key
    end
  end

  def current_selection?(kept, removed)
    return false unless kept && removed
    return false unless kept.content_version == params[:keep_content_version] &&
                        removed.content_version == params[:remove_content_version]

    key = Term.phrase_key(kept.phrase)
    key && key == Term.phrase_key(removed.phrase)
  end

  def merge_cards(kept, removed, translation)
    removed.destroy!
    normalized_phrase = Term.phrase_key(kept.phrase)
    attributes = {}
    attributes[:normalized_phrase] = normalized_phrase if kept.normalized_phrase != normalized_phrase
    if Term.meaning_key(kept.meaning) != Term.meaning_key(translation.meaning)
      attributes[:meaning] = translation.meaning
      attributes[:automatic_translation] = translation.automatic_translation
    end
    kept.update!(attributes) if attributes.any?
  end

  def render_stale_group
    render json: { errors: [STALE_GROUP_MESSAGE] }, status: :conflict
  end

  def render_invalid_card(error)
    render json: { errors: error.record.errors.full_messages }, status: :unprocessable_content
  end
end
