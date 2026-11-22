# frozen_string_literal: true

class TranslationBatch
  Snapshot = Data.define(:source_id, :user_id, :target_language, :target_language_revision, :cards)
  Card = Data.define(:id, :phrase, :content_version, :created_at) do
    def self.capture(term)
      return unless eligible?(term)

      new(term.id, term.phrase.dup.freeze, term.content_version, term.created_at)
    end

    def self.eligible?(term)
      term&.phrase.present? && Term.normalize_value_for(:meaning, term.meaning).nil?
    end

    def current?(term)
      self.class.eligible?(term) && term.phrase == phrase && term.content_version == content_version &&
        term.created_at == created_at
    end
  end

  # NOTE: Pass the source from the owner's association and the selected saved card IDs.
  def self.capture(source:, term_ids:)
    source.with_learning_lock do
      cards = source.terms.in_order_of(:id, term_ids.uniq).filter_map { |term| Card.capture(term) }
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

    outcomes = @snapshot.cards.to_h { |card| [card.id, :skipped] }
    return outcomes if outcomes.empty?

    language, pending = with_current_source do
      target = @source.target_language_for_translation
      [target, current_cards(@snapshot.cards).map(&:first)] if target
    end
    return outcomes unless pending&.any?

    translations = yield(language, pending.to_h { |card| [card.id, card.phrase] })
    apply(pending, translations, outcomes) || outcomes
  end

  private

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

  def current_cards(snapshots, lock: false)
    scope = @source.terms.where(id: snapshots.map(&:id)).order(:id)
    scope = scope.lock if lock
    cards = scope.index_by(&:id)
    snapshots.filter_map do |snapshot|
      term = cards[snapshot.id]
      [snapshot, term] if snapshot.current?(term)
    end
  end

  def apply(pending, translations, outcomes)
    translations = {} unless translations.is_a?(Hash)

    with_current_source do
      current_cards(pending, lock: true).each do |snapshot, term|
        meaning = normalized_meaning(translations.fetch(snapshot.id, nil))
        outcomes[snapshot.id] = meaning && term.update(meaning: meaning, automatic_translation: true) ? :applied : :failed
      end
      outcomes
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
