# frozen_string_literal: true

class RecallSnapshot
  PURPOSE = :recall_action
  UUID_FORMAT = /\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/
  CHANNELS = %w[web push dictionary source_reset].freeze
  UNTRANSLATED_MARKER = 'untranslated'

  def self.issue(source:, channel:, term: nil)
    presentation_id = SecureRandom.uuid if %w[web push].include?(channel)
    snapshot = [
      channel, source.user_id, source.id, source.learning_epoch, term&.id,
      term&.content_version, term&.learning_epoch, presentation_id
    ]
    snapshot << term.learnt_revision if channel == 'dictionary' && term&.learnt?
    snapshot << UNTRANSLATED_MARKER if channel == 'web' && term && term.meaning.blank?
    verifier.generate(snapshot, purpose: PURPOSE)
  end

  def self.read(token)
    return unless token.is_a?(String) && token.bytesize.between?(1, 1024)

    data = verifier.verified(token, purpose: PURPOSE)
    return unless data.is_a?(Array) && CHANNELS.include?(data.first)
    return unless data.size == 8 || valid_extension?(data)

    new(*data)
  end

  def self.valid_action_id?(value)
    value.is_a?(String) && UUID_FORMAT.match?(value)
  end

  def self.valid_extension?(data)
    return false unless data.size == 9
    return data.last == UNTRANSLATED_MARKER if data.first == 'web'

    data.first == 'dictionary' && data.last.is_a?(Integer) && data.last >= 0
  end
  private_class_method :valid_extension?

  def self.verifier
    Rails.application.message_verifier(:recall_snapshot)
  end
  private_class_method :verifier

  attr_reader :channel, :presentation_id, :term_id

  def initialize(channel, owner_id, source_id, source_epoch, term_id, version, term_epoch, presentation_id,
                 extension = nil)
    @channel, @owner_id, @source_id, @source_epoch = channel, owner_id, source_id, source_epoch
    @term_id, @version, @term_epoch, @presentation_id = term_id, version, term_epoch, presentation_id
    @learnt_revision = extension if channel == 'dictionary'
    @untranslated = channel == 'web' && extension == UNTRANSLATED_MARKER
  end

  def matches?(user, source, term_id)
    @owner_id == user.id && @owner_id == source.user_id && @source_id == source.id && @term_id == term_id
  end

  def current?(source, term)
    same_learning_cycle?(source, term) && @version == term&.content_version
  end

  def earlier_untranslated_version?(term)
    @untranslated && @version.is_a?(Integer) && @version < term.content_version
  end

  def same_learning_cycle?(source, term)
    @source_epoch == source.learning_epoch && @term_epoch == term&.learning_epoch
  end

  def learnt_revision_current?(term)
    term.learnt? && @learnt_revision == term.learnt_revision
  end
end
