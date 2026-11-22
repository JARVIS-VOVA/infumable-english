# frozen_string_literal: true

require Rails.root.join('db/migrate/20261122122154_remove_learnt_from_terms')

RSpec.describe RemoveLearntFromTerms do
  let(:connection) { ActiveRecord::Base.connection_pool.lease_connection }

  it 'preserves current progress and restores the legacy status from learnt_at on rollback', :aggregate_failures do
    connection.execute('CREATE SCHEMA remove_learnt_migration_spec')
    connection.execute('SET LOCAL search_path TO remove_learnt_migration_spec')
    connection.create_table(:terms) do |table|
      table.boolean :learnt, default: false, null: false, index: true
      table.datetime :learnt_at
      table.integer :learning_score
      table.bigint :success_count
      table.bigint :learnt_revision
      table.datetime :next_review_at
      table.datetime :updated_at, null: false
    end
    connection.execute(<<~SQL)
      INSERT INTO terms (learnt, learnt_at, learning_score, success_count, learnt_revision, next_review_at, updated_at)
      VALUES (FALSE, '2026-01-01', 3, 5, 2, '2026-01-08', '2026-01-05'),
             (TRUE, NULL, 2, 4, 1, '2026-01-06', '2026-01-06'),
             (FALSE, NULL, 0, 0, 0, NULL, '2026-01-07')
    SQL
    card_states_query = 'SELECT * FROM terms ORDER BY id'
    expected_progress = connection.select_all(card_states_query).to_a.map { |card| card.except('learnt') }

    ActiveRecord::Migration.suppress_messages { described_class.migrate(:up) }

    expect(connection.column_exists?(:terms, :learnt)).to be(false)
    expect(connection.index_exists?(:terms, :learnt)).to be(false)
    expect(connection.select_all(card_states_query).to_a).to eq(expected_progress)

    ActiveRecord::Migration.suppress_messages { described_class.migrate(:down) }

    expect(connection.index_exists?(:terms, :learnt, name: 'index_terms_on_learnt')).to be(true)
    expect(connection.select_all(card_states_query).to_a).to eq([
      expected_progress[0].merge('learnt' => true),
      expected_progress[1].merge('learnt' => false),
      expected_progress[2].merge('learnt' => false)
    ])
  end
end
