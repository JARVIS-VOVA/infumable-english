# frozen_string_literal: true

RSpec.describe TranslationProviderKey do
  it 'persists randomized ciphertext and excludes the decrypted key from model output', :aggregate_failures do
    api_key = 'fake-translation-key'
    groq_key = create(:user).translation_provider_keys.create!(provider: 'groq', api_key: api_key)
    another_key = create(:user).translation_provider_keys.create!(provider: 'groq', api_key: api_key)

    encrypted_values = described_class.with_connection do |connection|
      connection.select_values('SELECT api_key FROM translation_provider_keys')
    end

    expect(encrypted_values.join).not_to include(api_key)
    expect(encrypted_values.uniq.length).to eq(2)
    expect(groq_key.reload.api_key).to eq(api_key)
    expect(another_key.reload.api_key).to eq(api_key)
    expect(groq_key.inspect).not_to include(api_key)
    expect(groq_key.as_json).not_to have_key('api_key')
  end

  it 'enforces a single key per account and provider at the database level' do
    account = create(:user)
    account.translation_provider_keys.create!(provider: 'groq', api_key: 'first-key')

    expect do
      described_class.transaction(requires_new: true) do
        account.translation_provider_keys.create!(provider: 'groq', api_key: 'second-key')
      end
    end.to raise_error(ActiveRecord::RecordNotUnique)
  end
end
