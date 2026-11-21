# frozen_string_literal: true

RSpec.describe RecordRecall do
  include ActiveSupport::Testing::TimeHelpers

  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'Media') }
  let(:term) { source.terms.create!(phrase: 'work', meaning: 'праця') }

  it 'counts web and push separately and advances learnt reviews from early successes', :aggregate_failures do
    freeze_time do
      web = presentation('web')
      push = presentation('push')
      record(web)
      record(push)
      expect(term.reload).to have_attributes(learning_score: 2, success_count: 2)
      record(presentation('web'))
      learnt_at = Time.current
      expect(term.reload).to have_attributes(learnt_at: learnt_at, spacing_step: 0, next_review_at: 1.day.from_now)

      travel 1.hour
      [3, 7, 30, 30].each_with_index do |interval, index|
        record(presentation(index.even? ? 'web' : 'push'))
        expect(term.reload).to have_attributes(learning_score: 3, success_count: index + 4,
                                               learnt_at: learnt_at, next_review_at: interval.days.from_now)
      end
      expect(term.spacing_step).to eq(3)

      record(presentation('push'), 'forgot')
      expect(term.reload).to have_attributes(learning_score: 2, success_count: 7, learnt_at: nil,
                                             spacing_step: nil, next_review_at: 5.minutes.from_now)
      travel 1.minute
      record(presentation('web'))
      expect(term.reload).to have_attributes(learnt_at: Time.current, spacing_step: 0, next_review_at: 1.day.from_now)
    end
  end

  it 'floors failures at zero and pins the active threshold and rule version', :aggregate_failures do
    allow(RecallRules).to receive(:threshold).and_return(2)
    record(presentation('web'), 'forgot')
    expect(term.reload).to have_attributes(learning_score: 0, success_count: 0, learning_threshold: 2)
    expect(term.next_review_at).to be_within(1.second).of(5.minutes.from_now)

    allow(RecallRules).to receive(:threshold).and_return(4)
    record(presentation('web'))
    record(presentation('push'))
    expect(term.reload).to have_attributes(learning_score: 2, success_count: 2, learning_threshold: 2, learnt: true)

    [1, 0, 0].each do |score|
      record(presentation('web'), 'forgot')
      expect(term.reload).to have_attributes(learning_score: score, success_count: 2, learnt_at: nil)
    end
    expect(source.learning_actions.pluck(:rules_version, :learning_threshold).uniq).to eq([[1, 2]])
  end

  def presentation(channel)
    RecallSnapshot.issue(source: source, term: term, channel: channel)
  end

  def record(snapshot, answer = 'remember')
    described_class.new(user: owner, source: source, term_id: term.id, snapshot: snapshot, action_id: nil,
                        answer: answer).call
  end
end
