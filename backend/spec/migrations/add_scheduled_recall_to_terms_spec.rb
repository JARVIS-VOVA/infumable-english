# frozen_string_literal: true

require Rails.root.join('db/migrate/20261120234659_add_scheduled_recall_to_terms')

RSpec.describe AddScheduledRecallToTerms do
  let(:connection) { ActiveRecord::Base.connection_pool.lease_connection }

  it 'preserves legacy learnt status and dates while starting with no recorded successes', :aggregate_failures do
    connection.execute('CREATE SCHEMA scheduled_recall_migration_spec')
    connection.execute('SET LOCAL search_path TO scheduled_recall_migration_spec')
    connection.create_table(:sources)
    connection.create_table(:terms) do |table|
      table.references :source, null: false
      table.boolean :learnt, default: false, null: false
      table.datetime :learnt_at
      table.datetime :updated_at, null: false
    end
    connection.execute('INSERT INTO sources (id) VALUES (1)')
    connection.execute(<<~SQL)
      INSERT INTO terms (source_id, learnt, learnt_at, updated_at)
      VALUES (1, TRUE, NULL, '2026-01-01'),
             (1, TRUE, '2026-01-02', '2026-01-03'),
             (1, FALSE, '2026-01-04', '2026-01-05'),
             (1, FALSE, NULL, '2026-01-06')
    SQL

    ActiveRecord::Migration.suppress_messages { described_class.migrate(:up) }

    cards = connection.select_rows(<<~SQL)
      SELECT learnt, learnt_at::date::text, learning_score, success_count, learning_threshold, rules_version,
             next_review_at <= CURRENT_TIMESTAMP AS due
      FROM terms ORDER BY id
    SQL
    expect(cards).to eq([
      [true, '2026-01-01', 3, 0, 3, 1, true],
      [true, '2026-01-02', 3, 0, 3, 1, true],
      [true, '2026-01-04', 3, 0, 3, 1, true],
      [false, nil, 0, 0, nil, nil, nil]
    ])
  end
end
