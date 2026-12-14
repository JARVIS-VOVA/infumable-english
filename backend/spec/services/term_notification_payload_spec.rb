# frozen_string_literal: true

RSpec.describe TermNotificationPayload do
  ['a' * 10_000, '👩🏽‍💻Привіт世界' * 1000, "\x01\"\\\n" * 2000].each_with_index do |text, index|
    it "keeps long text variant #{index} inside a single encrypted push record", :aggregate_failures do
      subscription = create(:push_subscription)
      source = subscription.user.sources.create!(title: 'Words')
      term = source.terms.create!(phrase: text, meaning: 'Meaning')
      original_phrase = term.phrase
      snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'push')
      sender = PushNotificationSender.new(subscription)

      allow(WebPushConfig).to receive(:vapid).and_return({ public_key: 'public', private_key: 'private' })
      allow(WebPush).to receive(:payload_send) do |message:, p256dh:, auth:, **|
        expect(WebPush::Encryption.encrypt(message, p256dh, auth).bytesize).to be <= 4096
        expect(JSON.parse(message).fetch('body').length).to be <= described_class::MAX_BODY_LENGTH
      end

      sender.call(**described_class.for(term))
      sender.call(**described_class.for(term, snapshot: snapshot, subscription: subscription))
      sender.call(**described_class.feedback(term))

      expect(WebPush).to have_received(:payload_send).exactly(3).times
      expect(term.reload.phrase).to eq(original_phrase)
    end
  end

  it 'keeps short text and the deep link intact' do
    payload = described_class.for(Term.new(id: 7, phrase: 'hello', meaning: 'привіт'))

    expect(payload).to include(body: 'Hello - привіт', url: '/terms?term_id=7')
    expect(payload).not_to have_key(:actions)
  end

  it 'sends only the word for one shared push review, even before translation' do
    subscription = create(:push_subscription)
    second_device = create(:push_subscription, user: subscription.user)
    source = subscription.user.sources.create!(title: 'Words')
    term = source.terms.create!(phrase: 'hello')
    snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'push')

    first = described_class.for(term, snapshot: snapshot, subscription: subscription)
    second = described_class.for(term, snapshot: snapshot, subscription: second_device)

    expect(first).to include(body: 'Hello', actions: [{ action: 'remember', title: 'Remember' },
                                                     { action: 'forgot', title: 'Forgot' }])
    expect(first).to eq(second)
    expect(described_class.for(term, snapshot: snapshot, subscription: create(:push_subscription))).not_to have_key(:actions)
  end

  it 'includes the translation in review notifications when enabled' do
    subscription = create(:push_subscription, user: create(:user, notification_translation_enabled: true))
    source = subscription.user.sources.create!(title: 'Words')
    term = source.terms.create!(phrase: 'hello', meaning: 'привіт')
    snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'push')

    expect(described_class.for(term, snapshot: snapshot, subscription: subscription))
      .to include(body: 'Hello - привіт')
  end

  it 'includes the existing translation in read-only feedback' do
    term = Term.new(id: 7, phrase: 'hello', meaning: 'привіт')

    expect(described_class.feedback(term)).to include(body: 'Hello - привіт', url: '/terms?term_id=7', tag: 'feedback-7')
    expect(described_class.feedback(term)).not_to have_key(:actions)
  end
end
