# frozen_string_literal: true

class RecallSnapshot
  PURPOSE = :recall_action
  UUID_FORMAT = /\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/
  CHANNELS = %w[web push dictionary source_reset].freeze

  def self.issue(source:, channel:, term: nil)
    presentation_id = SecureRandom.uuid if %w[web push].include?(channel)
    snapshot = [channel, source.user_id, source.id, term&.id, presentation_id]
    verifier.generate(snapshot, purpose: PURPOSE)
  end

  def self.read(token)
    return unless token.is_a?(String) && token.bytesize.between?(1, 1024)

    data = verifier.verified(token, purpose: PURPOSE)
    return unless data.is_a?(Array) && CHANNELS.include?(data.first)
    return unless data.size == 5

    new(*data)
  end

  def self.valid_action_id?(value)
    value.is_a?(String) && UUID_FORMAT.match?(value)
  end

  def self.verifier
    Rails.application.message_verifier(:recall_snapshot)
  end
  private_class_method :verifier

  attr_reader :channel, :presentation_id, :term_id

  def initialize(channel, owner_id, source_id, term_id, presentation_id)
    @channel, @owner_id, @source_id = channel, owner_id, source_id
    @term_id, @presentation_id = term_id, presentation_id
  end

  def matches?(user, source, term_id)
    @owner_id == user.id && @owner_id == source.user_id && @source_id == source.id && @term_id == term_id
  end
end
