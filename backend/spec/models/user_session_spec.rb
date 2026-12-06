# frozen_string_literal: true

RSpec.describe UserSession, type: :model do
  self.use_transactional_tests = false

  let!(:owner) { create(:user) }

  after { owner.destroy! }

  it 'leaves the winning session active when two devices sign out all others at once', :aggregate_failures do
    first, = described_class.start(user: owner, user_agent: nil)
    second, = described_class.start(user: owner, user_agent: nil)
    devices = create_list(:push_subscription, 2, user: owner)

    connection_ids, responses = together(first.id, second.id, &:revoke_others!)

    expect(connection_ids.uniq.size).to eq(2)
    expect(responses).to contain_exactly(true, false)
    winner, loser = responses.first ? [first, second] : [second, first]
    expect(winner.reload).to be_active_at(Time.current)
    expect(loser.reload.revoked_at).to be_present
    expect(devices.map(&:reload)).to all(be_enabled)
  end

  def together(*session_ids)
    ready = Queue.new
    start = Queue.new
    workers = session_ids.map do |id|
      Thread.new do
        described_class.connection_pool.with_connection do |connection|
          user_session = described_class.find(id)
          ready << connection.object_id
          start.pop
          yield user_session
        end
      end
    end

    Timeout.timeout(10) do
      connection_ids = Array.new(workers.size) { ready.pop }
      workers.size.times { start << true }
      [connection_ids, workers.map(&:value)]
    end
  ensure
    workers&.each(&:kill)
  end
end
