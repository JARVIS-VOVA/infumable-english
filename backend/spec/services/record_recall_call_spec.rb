# frozen_string_literal: true

RSpec.describe RecordRecall, '#call', type: :model do
  self.use_transactional_tests = false

  it 'serializes two deliveries of the same action and one independent presentation', :aggregate_failures do
    owner = create(:user)
    source = owner.sources.create!(title: 'Media')
    term = source.terms.create!(phrase: 'work', meaning: 'праця')
    web = RecallSnapshot.issue(source: source, term: term, channel: 'web')
    push = RecallSnapshot.issue(source: source, term: term, channel: 'push')
    ready = Queue.new
    start = Queue.new
    workers = [web, web, push].map do |snapshot|
      Thread.new do
        ready << true
        start.pop
        Term.connection_pool.with_connection do
          described_class.new(
            user: User.find(owner.id), source: Source.find(source.id), term_id: term.id, snapshot: snapshot,
            action_id: nil, answer: 'remember'
          ).call
        end
      end
    end
    workers.size.times { ready.pop }
    workers.size.times { start << true }
    results = workers.map(&:value)

    expect(results.first).to eq(results.second)
    expect(source.learning_actions.count).to eq(2)
    expect(term.reload).to have_attributes(learning_score: 2, success_count: 2)
  ensure
    owner&.destroy!
  end
end
