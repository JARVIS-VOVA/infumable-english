# frozen_string_literal: true

RSpec.describe TermImport, type: :model do
  self.use_transactional_tests = false

  it 'serializes overlapping imports of the same translations', :aggregate_failures do
    owner = create(:user)
    source = owner.sources.create!(title: 'My dictionary')
    SourceProcessor.new(text: 'Bank bank', source_id: source.id).call
    blank = source.terms.first
    blank.update!(learnt_at: 1.day.ago)
    rows = [
      { source_id: source.id, phrase: 'BANK', meaning: 'institution' },
      { source_id: source.id, phrase: 'bank', meaning: 'shore' }
    ]
    ready = Queue.new
    start = Queue.new
    workers = Array.new(2) do
      Thread.new do
        ready << true
        start.pop
        Term.connection_pool.with_connection do
          described_class.new(user: User.find(owner.id), rows: rows).call.map(&:id)
        end
      end
    end
    2.times { ready.pop }
    2.times { start << true }

    expect(workers.map { |worker| worker.value.size }).to contain_exactly(0, 2)
    expect(source.terms.pluck(:meaning)).to contain_exactly('institution', 'shore')
    expect(blank.reload).to have_attributes(meaning: 'institution', learnt: false, content_version: 1)
    expect(source.phrase_frequencies.pluck(:occurrences)).to eq([2])
  ensure
    owner&.destroy!
  end
end
