# frozen_string_literal: true

class AiProviderKey < ApplicationRecord
  API_KEY_FORMAT = /\A[!-~]{1,512}\z/

  belongs_to :user

  encryption_key = Rails.application.key_generator.generate_key('translation provider API keys v1', 32)
  key_provider = ActiveRecord::Encryption::KeyProvider.new(ActiveRecord::Encryption::Key.new(encryption_key))
  encrypts :api_key, key_provider: key_provider, support_unencrypted_data: false, compress: false

  scope :connected, -> { where.not(api_key: nil) }

  validates :provider, inclusion: { in: TranslationProviderKeyVerification::ENDPOINTS.keys }
  normalizes :name, with: ->(name) { name.strip }
  validates :name, presence: true, length: { maximum: 80 }
  validate :supported_default_model
  validates :api_key, format: { with: API_KEY_FORMAT }, allow_nil: true

  def translation_api_key
    value = api_key
    value if API_KEY_FORMAT.match?(value)
  rescue ActiveRecord::Encryption::Errors::Decryption
    nil
  end

  private

  def supported_default_model
    return if TranslationProvider.supported?(provider, default_model)

    errors.add(:default_model, :inclusion)
  end

  def attribute_names_for_serialization
    super - ['api_key']
  end
end
