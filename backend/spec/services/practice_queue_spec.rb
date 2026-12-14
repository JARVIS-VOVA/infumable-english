# frozen_string_literal: true

RSpec.describe PracticeQueue do
  let(:source) { create(:user).sources.create!(title: 'Words') }

  it 'fills ten positions, returns the least recently answered active word, and replaces learnt words',
     :aggregate_failures do
    nine = 9.times.map do |index|
      source.terms.create!(phrase: "Word #{index}", last_reviewed_at: (10 - index).minutes.ago, success_count: 1)
    end
    replacement = source.terms.create!(phrase: 'Replacement', priority: 10)
    newcomer = source.terms.create!(phrase: 'Newcomer', priority: 20)
    queue = described_class.new(source.terms)

    expect(queue.next_card).to eq(newcomer)
    newcomer.update!(last_reviewed_at: Time.current, success_count: 1)
    expect(queue.next_card).to eq(nine.first)
    nine.first.update!(learnt_at: Time.current, success_count: 3)
    expect(queue.next_card).to eq(replacement)
  end

  it 'can share the active group across all sources when the caller supplies the user vocabulary' do
    old = source.terms.create!(phrase: 'Old', last_reviewed_at: 1.hour.ago)
    other_source = source.user.sources.create!(title: 'Other')
    9.times { |index| other_source.terms.create!(phrase: "New #{index}", last_reviewed_at: Time.current) }

    expect(described_class.new(source.user.terms).next_card).to eq(old)
  end

  it 'orders unseen words by priority and then by newest creation time' do
    source.terms.create!(phrase: 'Oldest', priority: 5, created_at: 2.days.ago)
    newest = source.terms.create!(phrase: 'Newest', priority: 5, created_at: 1.day.ago)

    expect(described_class.new(source.terms).next_card).to eq(newest)
  end

  it 'rotates only the ten most recently answered words when more than ten have started', :aggregate_failures do
    earlier = source.terms.create!(phrase: 'Earlier', last_reviewed_at: 1.hour.ago)
    other_source = source.user.sources.create!(title: 'Other')
    recent = 10.times.map do |index|
      other_source.terms.create!(phrase: "Recent #{index}", last_reviewed_at: (10 - index).minutes.ago)
    end
    queue = described_class.new(source.user.terms)

    expect(queue.next_card).to eq(recent.first)
    expect(queue.can_resume?(earlier)).to be(false)
    expect(queue.can_resume?(recent.first)).to be(true)

    recent.first.update!(last_reviewed_at: Time.current)
    expect(queue.next_card).to eq(recent.second)
  end
end
