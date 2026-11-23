# frozen_string_literal: true

class Api::V1::SourceTranslationsController < ApplicationController
  prepend_before_action :disable_caching_and_session_cookie

  def create
    unless params[:expected_user_id].to_s == current_user.id.to_s
      return render_error('The signed-in account changed. Reload the page to continue.', :conflict)
    end

    source = current_user.sources.find(params[:id])
    provider = params[:provider]
    unless TranslationProvider.supported?(provider, TranslationProvider::DEFAULT_MODEL)
      return render_error('Choose Groq or OpenRouter.')
    end

    cards = selected_cards
    unless valid_selection?(cards)
      return render_error("Select 1 to #{TranslationProvider::MAX_CARDS} saved cards to translate.")
    end

    selection = cards.to_h { |card| card.values_at('id', 'phrase') }
    results = TranslateSourceSelection.new(source: source, selection: selection, provider: provider).call
    render json: { results: results }
  rescue TranslateSourceSelection::Error => e
    render_error(e.message, e.status)
  end

  private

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

  def render_error(message, status = :unprocessable_content)
    render json: { errors: [message] }, status: status
  end
end
