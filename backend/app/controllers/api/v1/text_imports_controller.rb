# frozen_string_literal: true

class Api::V1::TextImportsController < ApplicationController
  before_action :no_store

  rescue_from ActionController::BadRequest, with: :render_bad_request
  rescue_from ActiveRecord::RecordInvalid, with: :render_validation_errors
  rescue_from TextImportFrequencies::InexactTotal, with: :render_inexact_total

  def create
    body = preview_body
    source = destination_source(body)
    frequencies = TextImportFrequencies.parse!(body['frequencies'])
    previews = current_user.text_import_previews
    previews.expired.delete_all

    result = if source.persisted?
      source.with_lock { prepare_preview(previews, source, frequencies) }
    else
      prepare_preview(previews, source, frequencies)
    end
    render json: result, status: :ok
  end

  def confirm
    source = current_user.text_import_previews.find(params[:id]).confirm!(current_user, selected_keys)
    render json: SourceBlueprint.render_as_hash(source, view: :owner), status: :ok
  end

  def destroy
    canceled = current_user.text_import_previews.find(params[:id]).cancel!
    head(canceled ? :no_content : :conflict)
  end

  private

  def preview_body
    # NOTE: Read the original array because Rails removes JSON null entries from request parameters.
    body = JSON.parse(request.raw_post) if request.media_type == 'application/json'
    unless body.is_a?(Hash) && (body.keys - %w[source_id source frequencies]).empty?
      raise ActionController::BadRequest, 'Send a JSON preview with word frequencies.'
    end

    body
  rescue JSON::ParserError
    raise ActionController::BadRequest, 'Send a JSON preview with word frequencies.'
  end

  def destination_source(body)
    return new_source(body['source']) unless body.key?('source_id')

    id = body['source_id']
    if body.key?('source') || !id.is_a?(Integer) || !id.between?(1, 2**63 - 1)
      raise ActionController::BadRequest, 'Choose one destination using a valid Source ID or new Source details.'
    end

    current_user.sources.find(id)
  end

  def new_source(attributes)
    unless attributes.is_a?(Hash) && (attributes.keys - %w[title is_public]).empty? &&
        attributes['title'].is_a?(String) && attributes['title'].valid_encoding? && !attributes['title'].include?("\0") &&
        [true, false].include?(attributes.fetch('is_public', false))
      raise ActionController::BadRequest, 'Provide a title and optional visibility for the new Source.'
    end

    source = current_user.sources.build(attributes)
    raise ActiveRecord::RecordInvalid, source unless source.valid?

    source
  end

  def selected_keys
    selection = request.request_parameters['selected_keys']
    return selection unless request.content_mime_type == Mime[:json] && selection.is_a?(Array)

    # NOTE: Rails removes null array entries when parsing request parameters.
    JSON.parse(request.raw_post)['selected_keys']
  end

  def prepare_preview(previews, source, frequencies)
    words = preview_words(source, frequencies)
    attributes = source.persisted? ? { source: } : { source_attributes: source.slice(:title, :is_public) }
    preview = previews.create!(**attributes, inputs: frequencies)

    { id: preview.id, words: }
  end

  def preview_words(source, frequencies)
    totals = TextImportFrequencies.totals_for!(source, frequencies)
    saved = SourceProcessor.matching_keys(source, frequencies.keys)
    frequencies.map do |key, count|
      {
        key:, phrase: SourceProcessor.display_phrase(key), existing: saved.include?(key),
        added_occurrences: count, total_occurrences: totals.fetch(key)
      }
    end.sort_by { |word| [-word[:total_occurrences], word[:key]] }
  end

  def render_validation_errors(error)
    render json: { errors: error.record.errors.full_messages }, status: :unprocessable_content
  end

  def render_bad_request(error)
    render json: { errors: [error.message] }, status: :bad_request
  end

  def render_inexact_total(error)
    render json: { errors: [error.message] }, status: :unprocessable_content
  end
end
