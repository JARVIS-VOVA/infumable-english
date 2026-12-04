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

  it 'includes the existing translation in read-only feedback' do
    term = Term.new(id: 7, phrase: 'hello', meaning: 'привіт')

    expect(described_class.feedback(term)).to include(body: 'Hello - привіт', url: '/terms?term_id=7', tag: 'feedback-7')
    expect(described_class.feedback(term)).not_to have_key(:actions)
  end
end
