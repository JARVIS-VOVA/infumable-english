# frozen_string_literal: true

class TextImportPreview < ApplicationRecord
  LIFETIME = 1.hour

  belongs_to :user
  belongs_to :source, optional: true

  scope :expired, -> { where(confirmed_at: nil).where(created_at: ...LIFETIME.ago) }

  def confirm!(user, selected_keys)
    invalid_selection! unless selected_keys.is_a?(Array) && selected_keys.all?(String)

    if source_id
      user.sources.find(source_id).with_lock { save_selection!(user, selected_keys) }
    else
      save_selection!(user, selected_keys)
    end
  end

  def cancel!
    with_lock { confirmed_at? ? false : destroy! }
  end

  private

  def save_selection!(user, selected_keys)
    with_lock do
      next user.sources.find(source_id) if confirmed_at?
      raise ActiveRecord::RecordNotFound if created_at < LIFETIME.ago

      validate_selection!(selected_keys)
      destination = source_id ? user.sources.find(source_id) : user.sources.create!(source_attributes)
      frequencies = frequencies_for(destination)
      TextImportFrequencies.totals_for!(destination, frequencies)
      SourceProcessor.apply(destination, frequencies, selected_keys)
      update!(source: destination, confirmed_at: Time.current, inputs: {}, source_attributes: nil)
      destination
    end
  end

  def validate_selection!(selected_keys)
    all_keys = legacy_inputs? ? inputs.values.flat_map(&:keys).to_set : inputs
    invalid_selection! unless selected_keys.all? { |key| all_keys.include?(key) }
  end

  def legacy_inputs?
    inputs.values.first.is_a?(Hash)
  end

  def frequencies_for(destination)
    return inputs unless legacy_inputs?

    # NOTE: Older drafts previewed only inputs missing from the legacy ledger, which is now read-only.
    counted = destination.text_inputs.where(fingerprint: inputs.keys).pluck(:fingerprint)
    inputs.except(*counted).each_value.each_with_object(Hash.new(0)) do |counts, total|
      counts.each { |key, count| total[key] += count }
    end
  end

  def invalid_selection!
    errors.add(:base, 'Select words from this preview.')
    raise ActiveRecord::RecordInvalid, self
  end
end
