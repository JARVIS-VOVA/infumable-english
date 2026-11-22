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

  context 'when a new interval version and threshold are active' do
    before do
      intervals = { short_interval: 10.minutes, long_intervals: [2.days, 5.days].freeze }.freeze
      stub_const('RecallRules::INTERVALS_BY_VERSION', RecallRules::INTERVALS_BY_VERSION.merge(2 => intervals).freeze)
      stub_const('RecallRules::CURRENT_VERSION', 2)
      allow(RecallRules).to receive(:threshold).and_return(4)
    end

    it 'keeps the ongoing cycle on its pinned threshold, schedule, and intervals', :aggregate_failures do
      freeze_time do
        due_at = 3.minutes.from_now
        term.update!(learning_score: 1, success_count: 1, learning_threshold: 3, rules_version: 1,
                     next_review_at: due_at)

        record(presentation('web'))
        expect(term.reload).to have_attributes(learning_score: 2, next_review_at: due_at)

        record(presentation('push'))
        expect(term.reload).to have_attributes(learning_score: 3, success_count: 3, spacing_step: 0,
                                               next_review_at: 1.day.from_now)

        record(presentation('push'))
        expect(term.reload).to have_attributes(spacing_step: 1, next_review_at: 3.days.from_now)

        record(presentation('web'), 'forgot')
        expect(term.reload).to have_attributes(learning_score: 2, learnt: false, spacing_step: nil,
                                               next_review_at: 5.minutes.from_now, learning_threshold: 3, rules_version: 1)
        expect(source.learning_actions.pluck(:rules_version, :learning_threshold).uniq).to eq([[1, 3]])
      end
    end

    it 'pins the active threshold and intervals on an unversioned card at its first answer', :aggregate_failures do
      freeze_time do
        record(presentation('push'))
        expect(term.reload).to have_attributes(learning_score: 1, learning_threshold: 4, rules_version: 2,
                                               next_review_at: 10.minutes.from_now)

        3.times { record(presentation('web')) }
        expect(term.reload).to have_attributes(learning_score: 4, learnt: true, spacing_step: 0,
                                               next_review_at: 2.days.from_now)

        2.times { record(presentation('push')) }
        expect(term.reload).to have_attributes(spacing_step: 1, next_review_at: 5.days.from_now)
        expect(source.learning_actions.pluck(:rules_version, :learning_threshold).uniq).to eq([[2, 4]])
      end
    end

    it 'pins the active rules at the next introduction after learning again', :aggregate_failures do
      freeze_time do
        term.update!(learning_score: 3, success_count: 4, learning_threshold: 3, rules_version: 1,
                     learnt_at: 1.day.ago, spacing_step: 1, next_review_at: 2.days.from_now)

        record(presentation('dictionary'), 'learn_again', action_id: SecureRandom.uuid)
        expect(term.reload).to have_attributes(learning_score: 0, success_count: 0, learning_threshold: nil,
                                               rules_version: nil, next_review_at: nil)

        RecallRules.new(term).introduce(term, at: Time.current)
        term.save!
        expect(term.reload).to have_attributes(learning_score: 0, success_count: 0, learning_threshold: 4,
                                               rules_version: 2, next_review_at: 10.minutes.from_now)
      end
    end
  end

  it 'rejects scheduling with an unsupported saved rule version', :aggregate_failures do
    term.update!(rules_version: 99, learning_threshold: 3)

    expect { record(presentation('web')) }.to raise_error(KeyError, /99/)
    expect(term.reload).to have_attributes(rules_version: 99, learning_score: 0, next_review_at: nil)
    expect(source.learning_actions).to be_empty
  end

  def presentation(channel)
    RecallSnapshot.issue(source: source, term: term, channel: channel)
  end

  def record(snapshot, answer = 'remember', action_id: nil)
    described_class.new(user: owner, source: source, term_id: term.id, snapshot: snapshot, action_id: action_id,
                        answer: answer).call
  end
end
