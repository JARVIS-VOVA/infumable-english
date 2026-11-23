# frozen_string_literal: true

class TranslationBatch
  Snapshot = Data.define(:source_id, :user_id, :target_language, :target_language_revision, :cards)
  Card = Data.define(:id, :phrase, :content_version, :created_at) do
    def self.capture(term, include_translated:)
      return unless term.phrase.present? && (include_translated || eligible?(term))

      new(term.id, term.phrase.dup.freeze, term.content_version, term.created_at)
    end

    def self.eligible?(term)
      term&.phrase.present? && Term.normalize_value_for(:meaning, term.meaning).nil?
    end

    def current?(term)
      self.class.eligible?(term) && same_phrase?(term) && term.content_version == content_version
    end

    def same_phrase?(term)
      term && term.phrase == phrase && term.created_at == created_at
    end
  end

  # NOTE: Pass the source from the owner's association and the selected saved card IDs.
  def self.capture(source:, term_ids:, include_translated: false)
    source.with_learning_lock do
      cards = source.terms.in_order_of(:id, term_ids.uniq).filter_map do |term|
        Card.capture(term, include_translated: include_translated)
      end
      Snapshot.new(source.id, source.user_id, source.target_language&.dup&.freeze,
                   source.target_language_revision, cards.freeze)
    end
  end

  def initialize(source:, snapshot:)
    @source = source
    @snapshot = snapshot
  end

  # NOTE: The block receives the target language and a { card_id => phrase } map and returns { card_id => meaning }.
  # NOTE: Skipped cards became ineligible or could not be sent. Failed cards had missing or unusable results.
  def call
    raise ArgumentError, 'Translate outside a database transaction' if Source.current_transaction.open?

    target, phrases = current_phrases
    return default_outcomes if phrases.empty?

    sent_ids = phrases.keys
    apply(yield(target, phrases), card_ids: sent_ids)
  end

  def current_phrases(include_translated: false)
    return [nil, {}] if @snapshot.cards.empty?

    with_current_source do
      target = @source.target_language_for_translation
      if target
        cards = current_cards(@snapshot.cards, include_translated: include_translated)
        [target, cards.to_h { |card, _term| [card.id, card.phrase] }]
      end
    end || [nil, {}]
  end

  def apply(translations, card_ids:)
    outcomes = default_outcomes
    translations = {} unless translations.is_a?(Hash)
    pending = @snapshot.cards.select { |card| card_ids.include?(card.id) }

    with_current_source do
      current_cards(pending, lock: true).each do |snapshot, term|
        meaning = normalized_meaning(translations.fetch(snapshot.id, nil))
        outcomes[snapshot.id] = meaning && term.update(meaning: meaning, automatic_translation: true) ? :applied : :failed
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
      next unless @source.user_id == @snapshot.user_id && @source.target_language == @snapshot.target_language &&
                  @source.target_language_revision == @snapshot.target_language_revision

      yield
    end
  rescue ActiveRecord::RecordNotFound
    raise if locked
  end

  def current_cards(snapshots, lock: false, include_translated: false)
    scope = @source.terms.where(id: snapshots.map(&:id)).order(:id)
    scope = scope.lock if lock
    cards = scope.index_by(&:id)
    snapshots.filter_map do |snapshot|
      term = cards[snapshot.id]
      matching = include_translated ? snapshot.same_phrase?(term) : snapshot.current?(term)
      [snapshot, term] if matching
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
