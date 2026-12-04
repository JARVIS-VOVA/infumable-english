# frozen_string_literal: true

class Api::V1::SourceTranslationsController < ApplicationController
  prepend_before_action :disable_caching_and_session_cookie
  before_action :verify_account

  def create
    source = current_user.sources.find(params[:id])
    connection = translation_connection
    model = params[:model]
    return render_error('Choose a connected key and a supported model.') unless supported_selection?(connection, model)

    cards = selected_cards
    unless valid_selection?(cards)
      return render_error("Select 1 to #{TranslationProvider::MAX_CARDS} saved cards to translate.")
    end

    selection = cards.to_h { |card| card.values_at('id', 'phrase') }
    results = TranslateSourceSelection.new(source: source, selection: selection, connection: connection, model: model).call
    render json: { results: results }
  rescue TranslateSourceSelection::Error => e
    kind = e.is_a?(TranslateSourceSelection::ProviderError) ? 'provider' : 'request'
    render_error(e.message, e.status, kind: kind)
  end

  def estimate
    source = current_user.sources.find(params[:id])
    connection = translation_connection
    model = params[:model]
    return render_error('Choose a connected key and a supported model.') unless supported_selection?(connection, model)

    provider = connection.provider

    term_ids = estimate_term_ids
    return render_error('Choose saved cards to estimate translation cost.') unless term_ids

    route = TranslationProvider::OPENROUTER_ROUTE if provider == 'openrouter'
    estimate = selection_estimate(source, provider, model, term_ids)
    refreshing = estimate == TranslationCostEstimate::REFRESH_IN_PROGRESS
    render json: { model: model, route: route, estimate: refreshing ? nil : estimate },
           status: refreshing ? :accepted : :ok
  end

  private

  def translation_connection
    value = params[:provider_key_id]
    return unless value.is_a?(String) || value.is_a?(Integer)

    id = Integer(value.to_s, 10, exception: false)
    current_user.ai_provider_keys.connected.find_by(id: id) if id&.positive?
  end

  def supported_selection?(connection, model)
    connection && TranslationProvider.supported?(connection.provider, model)
  end

  def verify_account
    return if params[:expected_user_id].to_s == current_user.id.to_s

    render_error('The signed-in account changed. Reload the page to continue.', :conflict)
  end

  def estimate_term_ids
    ids = params[:term_ids]
    return unless ids.is_a?(Array) && ids.size.between?(1, TranslationProvider::MAX_CARDS) && ids.uniq.size == ids.size
    return unless ids.all? { |id| id.is_a?(String) && /\A[1-9][0-9]{0,18}\z/.match?(id) }

    ids.map(&:to_i)
  end

  def selection_estimate(source, provider, model, term_ids)
    language = current_user.translation_language
    return unless language

    saved = source.terms.where(id: term_ids).pluck(:id, :phrase).to_h
    return unless saved.size == term_ids.size && saved.values.all?(&:present?)

    phrases = term_ids.index_with { |id| saved.fetch(id) }
    estimate = TranslationCostEstimate.new(provider: provider, model: model).call(language: language, phrases: phrases)
    return estimate if estimate == TranslationCostEstimate::REFRESH_IN_PROGRESS

    estimate&.merge(target_language: language, cards: phrases.map { |id, phrase| { id: id, phrase: phrase } })
  end

  def selected_cards
    return unless request.content_mime_type == Mime[:json]

    # NOTE: Rails drops null array entries during JSON parameter normalization.
    body = JSON.parse(request.raw_post.presence || '{}')
    body['cards'] if body.is_a?(Hash)
  end

  def valid_selection?(cards)
    cards.is_a?(Array) && cards.size.between?(1, TranslationProvider::MAX_CARDS) &&
      cards.all? { |card| valid_card?(card) } && cards.pluck('id').uniq.size == cards.size
  end

  def valid_card?(card)
    return false unless card.is_a?(Hash) && card.keys.sort == %w[id phrase]

    id, phrase = card.values_at('id', 'phrase')
    id.is_a?(Integer) && id.positive? && phrase.is_a?(String) && phrase.present?
  end

  def disable_caching_and_session_cookie
    # NOTE: A late translation response must not overwrite a cookie from a more recent sign-in.
    request.session_options[:skip] = true
    response.headers['Cache-Control'] = 'no-store'
  end

  def render_error(message, status = :unprocessable_content, kind: 'request')
    response.set_header('Translation-Error', kind)
    render json: { errors: [message] }, status: status
  end
end
