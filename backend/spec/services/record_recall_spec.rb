# frozen_string_literal: true

RSpec.describe RecordRecall do
  include ActiveSupport::Testing::TimeHelpers

  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'Vocabulary') }
  let(:term) { source.terms.create!(phrase: 'King') }

  it 'increments remember, applies the user threshold, and returns learnt words on forgot', :aggregate_failures do
    freeze_time do
      record(term, 'remember')
      expect(term.reload).to have_attributes(success_count: 1, learnt_at: nil, last_reviewed_at: Time.current)
      travel 1.minute
      expect(record(term, 'remember')).to include(newly_learnt: false)
      expect(term.reload).to have_attributes(success_count: 2, learnt_at: nil)
      travel 1.minute
      expect(record(term, 'remember')).to include(newly_learnt: true)
      expect(term.reload).to have_attributes(success_count: 3, learnt_at: Time.current)

      travel 1.minute
      expect(record(term, 'forgot')).to include(returned_to_learning: true)
      expect(term.reload).to have_attributes(success_count: 2, learnt_at: nil, last_reviewed_at: Time.current)
      2.times { record(term, 'forgot') }
      expect(term.reload.success_count).to eq(0)
    end
  end

  it 'allows an already-open card to increment the newly reset progress', :aggregate_failures do
    term.update!(success_count: 3, learnt_at: Time.current, last_reviewed_at: Time.current)
    previous = RecallSnapshot.issue(source: source, term: term, channel: 'web')
    record(term, 'learn_again', channel: 'dictionary')
    expect(term.reload).to have_attributes(learnt_at: nil, success_count: 0, last_reviewed_at: nil)

    record(term, 'remember', snapshot: previous)
    expect(term.reload).to have_attributes(learnt_at: nil, success_count: 1)
  end

  it 'uses a changed threshold for unlearnt words on their next answer without changing learnt words',
     :aggregate_failures do
    term.update!(success_count: 4)
    learnt = source.terms.create!(phrase: 'Book', success_count: 5, learnt_at: 1.hour.ago)
    learnt_at = learnt.reload.learnt_at
    owner.update!(learning_threshold: 5)

    expect(term.reload).to have_attributes(success_count: 4, learnt_at: nil)
    expect(learnt.reload).to have_attributes(success_count: 5, learnt_at:)
    expect(record(term, 'remember')).to include(newly_learnt: true)
    expect(term.reload).to have_attributes(success_count: 5, learnt_at: be_present)
    expect(learnt.reload).to have_attributes(success_count: 5, learnt_at:)
  end

  def record(card, answer, channel: 'web', snapshot: nil)
    snapshot ||= RecallSnapshot.issue(source: source, term: card, channel: channel)
    described_class.new(
      user: owner, source: source, term_id: card.id, snapshot: snapshot,
      action_id: channel == 'dictionary' ? SecureRandom.uuid : nil, answer: answer
    ).call
  end
end
