# frozen_string_literal: true

class TranslateSourceSelection
  class Error < StandardError
    attr_reader :status

    def initialize(message, status = :unprocessable_content)
      super(message)
      @status = status
    end
  end

  class ProviderError < Error; end

  PROVIDER_NAMES = { 'groq' => 'Groq', 'openrouter' => 'OpenRouter' }.freeze
  PROVIDER_ERRORS = {
    authorization: ['rejected the saved API key. Check the key in Settings.', :unprocessable_content],
    budget_exhausted: ['reported insufficient credits. Check the balance for your key.', :unprocessable_content],
    model_unavailable: ['could not use the selected model.', :service_unavailable],
    route_unavailable: ['could not confirm the Groq route for this model.', :service_unavailable],
    request_rejected: ['rejected the translation request.', :bad_gateway],
    rate_limited: ['rate limit reached. Try again when the limit resets.', :too_many_requests],
    provider_unavailable: ['could not be reached. Try translating again.', :service_unavailable],
    input_too_large: ['request is too large. Select fewer or shorter cards.', :content_too_large],
    invalid_response: ['returned an unreadable translation response.', :bad_gateway]
  }.freeze

  def initialize(source:, selection:, provider:)
    @source = source
    @selection = selection
    @term_ids = selection.keys
    @provider = provider
    @provider_name = PROVIDER_NAMES.fetch(provider)
    @transport = TranslationProvider.new(provider: provider, model: TranslationProvider::DEFAULT_MODEL)
  end

  def call
    raise ArgumentError, 'Translate outside a database transaction' if Source.current_transaction.open?

    batch = capture_batch
    route_error = @transport.route_error
    raise_provider_error(route_error) if route_error

    language, phrases, key = prepare_request(batch)
    response = @transport.translate(language: language, phrases: phrases, api_key: key)
    raise_provider_error(response.failure_code) if response.failure_code

    save_results(batch, response.translations)
  end

  private

  def capture_batch
    @source.with_learning_lock do
      raise Error, 'Set a target language for this source before translating.' unless @source.target_language_for_translation

      stored_phrases = @source.terms.where(id: @term_ids).pluck(:id, :phrase).to_h
      if stored_phrases.size != @term_ids.size
        raise Error, 'Choose saved cards with an English word or phrase from this source.'
      end
      verify_selected_phrases!(stored_phrases)

      connection = provider_connection
      raise Error, "Connect your #{@provider_name} API key in Settings." unless connection&.translation_api_key

      @credential = credential_identity(connection)
      snapshot = TranslationBatch.capture(source: @source, term_ids: @term_ids, include_translated: true)
      TranslationBatch.new(source: @source, snapshot: snapshot)
    end
  end

  def prepare_request(batch)
    @source.with_learning_lock do
      key = current_key!
      language, phrases = batch.current_phrases(include_translated: true)
      raise Error.new('The source language changed. Review the selection and try again.', :conflict) unless language

      verify_selected_phrases!(phrases)
      [language, phrases, key]
    end
  end

  def save_results(batch, translations)
    @source.with_learning_lock do
      current_key!
      outcomes = batch.apply(translations, card_ids: @term_ids)
      cards = @source.terms.where(id: @term_ids).with_observed_frequency.index_by(&:id)
      outcomes.map do |id, outcome|
        card = cards[id]
        { id: id, outcome: outcome,
          card: card && TermBlueprint.render_as_hash(card, view: :dictionary, source: @source) }
      end
    end
  end

  def provider_connection
    @source.user.translation_provider_keys.connected.lock.find_by(provider: @provider)
  end

  def current_key!
    connection = provider_connection
    key = connection&.translation_api_key
    return key if key && credential_identity(connection) == @credential

    raise Error.new("The #{@provider_name} API key changed. Review it in Settings and try again.", :conflict)
  end

  def credential_identity(connection)
    [connection.id, connection.ciphertext_for(:api_key)]
  end

  def verify_selected_phrases!(phrases)
    return if phrases == @selection

    raise Error.new('A selected card changed. Review the current words and select them again.', :conflict)
  end

  def raise_provider_error(code)
    message, status = PROVIDER_ERRORS.fetch(code)
    raise ProviderError.new("#{@provider_name} #{message}", status)
  end
end
