# frozen_string_literal: true

RSpec.describe Source do
  it 'copies definitions and meaning-only terms while resetting learning progress' do
    owner = create(:user)
    reader = create(:user)
    source = described_class.create!(user: owner, title: 'Shared words', is_public: true)
    source.terms.create!(user: owner, phrase: 'hello', meaning: 'привіт', priority: 3, learnt: true)
    source.terms.create!(user: owner, phrase: nil, meaning: 'meaning only')

    copy = source.copy_to_user(reader)

    expect(copy).to have_attributes(user_id: reader.id, is_public: false)
    expect(copy.terms.pluck(:phrase, :meaning, :learnt)).to contain_exactly(
      ['hello', 'привіт', false], [nil, 'meaning only', false]
    )
    expect(source.terms.find_by(phrase: 'hello')).to be_learnt
  end
end
