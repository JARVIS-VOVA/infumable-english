# frozen_string_literal: true

class Api::V1::TextImportsController < ApplicationController
  before_action :no_store

  rescue_from ActionController::BadRequest, with: :render_bad_request
  rescue_from ActiveRecord::RecordInvalid, with: :render_validation_errors
  rescue_from TextImportFrequencies::InexactTotal, with: :render_inexact_total

  def create
    body = import_body
    source = destination_source(body)
    frequencies = TextImportFrequencies.parse!(body['frequencies'])

    if source.persisted?
      source.with_learning_lock { SourceProcessor.apply(source, frequencies, frequencies.keys) }
    else
      Source.transaction do
        source.save!
        SourceProcessor.apply(source, frequencies, frequencies.keys)
      end
    end

    render json: SourceBlueprint.render_as_hash(source, view: :owner), status: :ok
  end

  private

  def import_body
    # NOTE: Read the original array because Rails removes JSON null entries from request parameters.
    body = JSON.parse(request.raw_post) if request.media_type == 'application/json'
    unless body.is_a?(Hash) && (body.keys - %w[source_id source frequencies]).empty?
      raise ActionController::BadRequest, 'Send a JSON import with word frequencies.'
    end

    body
  rescue JSON::ParserError
    raise ActionController::BadRequest, 'Send a JSON import with word frequencies.'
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
    unless attributes.is_a?(Hash) && (attributes.keys - ['title']).empty? &&
        attributes['title'].is_a?(String) && attributes['title'].valid_encoding? && !attributes['title'].include?("\0")
      raise ActionController::BadRequest, 'Provide a title for the new Source.'
    end

    source = current_user.sources.build(attributes)
    raise ActiveRecord::RecordInvalid, source unless source.valid?

    source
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
