# frozen_string_literal: true

RSpec.describe AiProviderKey do
  it 'persists randomized ciphertext and excludes the decrypted key from model output', :aggregate_failures do
    api_key = 'fake-translation-key'
    groq_key = create(:user).ai_provider_keys.create!(provider: 'groq', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: api_key)
    another_key = create(:user).ai_provider_keys.create!(provider: 'groq', name: 'Test key', default_model: TranslationProvider::DEFAULT_MODEL, api_key: api_key)

    encrypted_values = described_class.with_connection do |connection|
      connection.select_values('SELECT api_key FROM ai_provider_keys')
    end

    expect(encrypted_values.join).not_to include(api_key)
    expect(encrypted_values.uniq.length).to eq(2)
    expect(groq_key.reload.api_key).to eq(api_key)
    expect(another_key.reload.api_key).to eq(api_key)
    expect(groq_key.inspect).not_to include(api_key)
    expect(groq_key.as_json).not_to have_key('api_key')
  end

  it 'allows multiple independently named keys for the same account and provider' do
    account = create(:user)
    model = TranslationProvider::DEFAULT_MODEL
    account.ai_provider_keys.create!(provider: 'groq', name: 'Personal', default_model: model, api_key: 'first-key')
    account.ai_provider_keys.create!(provider: 'groq', name: 'Work', default_model: model, api_key: 'second-key')

    expect(account.ai_provider_keys.pluck(:name)).to contain_exactly('Personal', 'Work')
  end
end
