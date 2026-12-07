# frozen_string_literal: true

class TranslationBatch
  Snapshot = Data.define(:source_id, :user_id, :target_language, :cards)
  Card = Data.define(:id, :phrase, :created_at) do
    def self.capture(term, include_translated:)
      return unless term.phrase.present? && (include_translated || term.meaning.blank?)

      new(term.id, term.phrase.dup.freeze, term.created_at)
    end
  end

  # NOTE: Pass the source from the owner's association and the selected saved card IDs.
  def self.capture(source:, term_ids:, include_translated: false)
    source.with_learning_lock do
      cards = source.terms.in_order_of(:id, term_ids.uniq).filter_map do |term|
        Card.capture(term, include_translated: include_translated)
      end
      Snapshot.new(source.id, source.user_id, source.user.translation_language&.freeze, cards.freeze)
    end
  end

  def initialize(source:, snapshot:)
    @source = source
    @snapshot = snapshot
  end

  # NOTE: The block receives the target language and a { card_id => phrase } map and returns { card_id => meaning }.
  def call
    raise ArgumentError, 'Translate outside a database transaction' if Source.current_transaction.open?

    target, phrases = current_phrases
    return default_outcomes if phrases.empty?

    apply(yield(target, phrases), card_ids: phrases.keys)
  end

  def current_phrases(include_translated: false)
    return [nil, {}] unless @snapshot.target_language && @snapshot.cards.any?

    with_current_source do
      cards = existing_cards(@snapshot.cards).select do |snapshot, term|
        term.phrase == snapshot.phrase && (include_translated || term.meaning.blank?)
      end
      [@snapshot.target_language, cards.to_h { |card, _term| [card.id, card.phrase] }]
    end || [nil, {}]
  end

  def apply(translations, card_ids:)
    outcomes = default_outcomes
    translations = {} unless translations.is_a?(Hash)
    pending = @snapshot.cards.select { |card| card_ids.include?(card.id) }

    with_current_source do
      existing_cards(pending, lock: true).each do |snapshot, term|
        meaning = normalized_meaning(translations.fetch(snapshot.id) { nil })
        outcomes[snapshot.id] = meaning && term.update(meaning: meaning) ? :applied : :failed
      end
    end
    outcomes
  end

  private

  def default_outcomes
    @snapshot.cards.to_h { |card| [card.id, :skipped] }
  end

  def with_current_source
    return unless @source.id == @snapshot.source_id && @source.user_id == @snapshot.user_id
    return unless @source.user

    locked = false
    @source.with_learning_lock do
      locked = true
      yield if @source.user_id == @snapshot.user_id
    end
  rescue ActiveRecord::RecordNotFound
    raise if locked
  end

  def existing_cards(snapshots, lock: false)
    scope = @source.terms.where(id: snapshots.map(&:id)).order(:id)
    scope = scope.lock if lock
    cards = scope.index_by(&:id)
    snapshots.filter_map do |snapshot|
      term = cards[snapshot.id]
      [snapshot, term] if term && term.created_at == snapshot.created_at
    end
  end

  def normalized_meaning(value)
    return unless value.is_a?(String) && value.valid_encoding?

    text = value.encode(Encoding::UTF_8)
    Term.normalize_value_for(:meaning, text) unless text.include?("\0")
  rescue EncodingError
    nil
  end
end
