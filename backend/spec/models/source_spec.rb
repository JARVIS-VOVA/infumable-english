# frozen_string_literal: true

RSpec.describe Source do
  it 'copies definitions and meaning-only terms while resetting learning progress' do
    owner = create(:user)
    reader = create(:user)
    source = described_class.create!(user: owner, title: 'Shared words')
    source.terms.create!(phrase: 'hello', meaning: 'привіт', priority: 3, learnt_at: 1.day.ago)
    source.terms.create!(phrase: nil, meaning: 'meaning only')

    copy = source.copy_to_user(reader)

    expect(copy).to have_attributes(user_id: reader.id)
    expect(copy.terms.map { |card| [card.phrase, card.meaning, card.learnt?] }).to contain_exactly(
      ['Hello', 'привіт', false], [nil, 'meaning only', false]
    )
    expect(source.terms.find_by(phrase: 'hello')).to be_learnt
  end

  it 'copies learning status only for an exact previously learnt phrase and translation' do
    owner = create(:user)
    reader = create(:user)
    source = described_class.create!(user: owner, title: 'Shared words')
    existing = described_class.create!(user: reader, title: 'My words')
    existing.terms.create!(phrase: 'WORK', meaning: 'праця', learnt_at: 1.day.ago)
    existing.terms.create!(phrase: 'DON’T', meaning: 'не роби', learnt_at: 1.day.ago)
    existing.terms.create!(phrase: 'Coffee', meaning: "cafe\u0301", learnt_at: 1.day.ago)
    existing.terms.create!(phrase: 'bank', meaning: 'берег')
    existing.terms.create!(phrase: 'empty', learnt_at: 1.day.ago)
    existing.terms.create!(meaning: 'definition only', learnt_at: 1.day.ago)

    cards = [
      ['Work', 'праця'], ['Work', 'праця'], ['Worked', 'праця'], ['Work', 'працювати'], ['Work', 'Праця'],
      ["Don't", 'не роби'], ['Bank', 'берег'], ['Empty', nil], [nil, 'definition only'], ['Coffee', 'café']
    ]
    cards.each { |phrase, meaning| source.terms.create!(phrase: phrase, meaning: meaning, learnt_at: 1.day.ago) }

    copy = source.copy_to_user(reader)

    expect(copy.terms.map { |card| [card.phrase, card.meaning, card.learnt?] }).to contain_exactly(
      ['Work', 'праця', true], ['Work', 'праця', true], ['Worked', 'праця', false], ['Work', 'працювати', false],
      ['Work', 'Праця', false], ["Don't", 'не роби', true], ['Bank', 'берег', false], ['Empty', nil, false],
      [nil, 'definition only', false], ['Coffee', 'café', true]
    )
  end
end
