# frozen_string_literal: true

RSpec.describe WebPushConfig do
  it 'reads VAPID configuration from Rails credentials' do
    config = { subject: 'mailto:test@example.com', public_key: 'public', private_key: 'private' }
    allow(Rails.application).to receive(:credentials).and_return({ web_push: config })

    expect(described_class.vapid).to eq(config)
  end

  it 'explains where to configure missing keys' do
    allow(Rails.application).to receive(:credentials).and_return({})

    expect { described_class.vapid }.to raise_error(RuntimeError, /Rails credentials/)
  end
end
