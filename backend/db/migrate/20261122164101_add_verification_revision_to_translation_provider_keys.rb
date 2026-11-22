# frozen_string_literal: true

class AddVerificationRevisionToTranslationProviderKeys < ActiveRecord::Migration[8.1]
  def change
    change_column_null :translation_provider_keys, :api_key, true
    add_column :translation_provider_keys, :verification_revision, :bigint, null: false, default: 0

    reversible do |direction|
      direction.down { execute 'DELETE FROM translation_provider_keys WHERE api_key IS NULL' }
    end
  end
end
