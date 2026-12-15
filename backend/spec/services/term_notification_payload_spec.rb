# frozen_string_literal: true

RSpec.describe TermNotificationPayload do
  ['a' * 10_000, '👩🏽‍💻Привіт世界' * 1000, "\x01\"\\\n" * 2000].each_with_index do |text, index|
    it "keeps long text variant #{index} inside a single encrypted push record", :aggregate_failures do
      subscription = create(:push_subscription)
      source = subscription.user.sources.create!(title: 'Words')
      term = source.terms.create!(phrase: text, meaning: 'Meaning')
      original_phrase = term.phrase
      sender = PushNotificationSender.new(subscription)

      allow(WebPushConfig).to receive(:vapid).and_return({ public_key: 'public', private_key: 'private' })
      allow(WebPush).to receive(:payload_send) do |message:, p256dh:, auth:, **|
        expect(WebPush::Encryption.encrypt(message, p256dh, auth).bytesize).to be <= 4096
        expect(JSON.parse(message).fetch('body').length).to be <= described_class::MAX_BODY_LENGTH
      end

      sender.call(**described_class.for(term))

      expect(WebPush).to have_received(:payload_send).once
      expect(term.reload.phrase).to eq(original_phrase)
    end
  end

  it 'includes phrase and meaning and a plain term link' do
    payload = described_class.for(Term.new(id: 7, phrase: 'hello', meaning: 'привіт'))

    expect(payload).to include(body: 'Hello - привіт', url: '/terms?term_id=7')
    expect(payload).not_to have_key(:actions)
  end

  it 'uses the meaning for a legacy definition-only card' do
    payload = described_class.for(Term.new(id: 7, phrase: nil, meaning: 'привіт'))

    expect(payload).to include(body: 'привіт', url: '/terms?term_id=7')
  end
end
