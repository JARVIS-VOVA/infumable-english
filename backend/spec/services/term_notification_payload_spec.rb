# frozen_string_literal: true

RSpec.describe TermNotificationPayload do
  ['a' * 10_000, '👩🏽‍💻Привіт世界' * 1000, "\x01\"\\\n" * 2000].each_with_index do |text, index|
    it "keeps long text variant #{index} inside a single encrypted push record" do
      term = Term.new(id: 7, phrase: text, meaning: 'Meaning')
      original_phrase = term.phrase
      subscription = attributes_for(:push_subscription)
      payload = described_class.for(term)
      message = payload.except(:term).merge(term_id: term.id, icon: '/logo192.png', badge: '/logo192.png').to_json

      encrypted = WebPush::Encryption.encrypt(message, subscription[:p256dh], subscription[:auth])

      expect(encrypted.bytesize).to be <= 4096
      expect(payload[:body].length).to be <= described_class::MAX_BODY_LENGTH
      expect(term.phrase).to eq(original_phrase)
    end
  end

  it 'keeps short text and the deep link intact' do
    payload = described_class.for(Term.new(id: 7, phrase: 'hello', meaning: 'привіт'))

    expect(payload).to include(body: 'hello - привіт', url: '/terms?term_id=7')
  end
end
