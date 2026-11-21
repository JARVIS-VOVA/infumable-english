# frozen_string_literal: true

require Rails.root.join('db/migrate/20261120225339_move_term_ownership_to_sources')

RSpec.describe MoveTermOwnershipToSources do
  let(:connection) { ActiveRecord::Base.connection_pool.lease_connection }

  before do
    connection.execute('CREATE SCHEMA term_ownership_migration_spec')
    connection.execute('SET LOCAL search_path TO term_ownership_migration_spec')
    connection.create_table(:sources) { |t| t.bigint :user_id, null: false }
    connection.create_table(:terms) do |t|
      t.references :source
      t.references :user
      t.string :phrase
    end
    connection.execute('INSERT INTO sources (id, user_id) VALUES (1, 10)')
  end

  it 'reports each invalid ownership case and leaves the rows and schema intact', :aggregate_failures do
    connection.execute(<<~SQL)
      INSERT INTO terms (source_id, user_id, phrase)
      VALUES (NULL, 10, 'missing source'), (2, 10, 'orphan'), (1, 20, 'wrong owner'), (1, NULL, 'legacy')
    SQL
    connection.add_foreign_key(:terms, :sources, validate: false)
    original = connection.select_rows('SELECT * FROM terms ORDER BY id')

    expect { migrate(:up) }.to raise_error(RuntimeError, /missing_source=1, orphaned_source=1, conflicting_owner=1/)
    expect(connection.select_rows('SELECT * FROM terms ORDER BY id')).to eq(original)
    expect(connection.column_exists?(:terms, :source_id, null: true)).to be(true)
    expect(connection.index_exists?(:terms, :user_id)).to be(true)
  end

  it 'preserves terms with a valid source, including legacy terms without a user', :aggregate_failures do
    connection.add_foreign_key(:terms, :sources)
    connection.execute("INSERT INTO terms (source_id, user_id, phrase) VALUES (1, NULL, 'legacy'), (1, 10, 'owned')")
    original = connection.select_rows('SELECT id, source_id, phrase FROM terms ORDER BY id')

    migrate(:up)

    expect(connection.select_rows('SELECT id, source_id, phrase FROM terms ORDER BY id')).to eq(original)
    expect(connection.column_exists?(:terms, :source_id, null: false)).to be(true)
    expect(connection.column_exists?(:terms, :user_id)).to be(false)
    expect(connection.index_exists?(:terms, :user_id)).to be(false)
    expect(connection.foreign_key_exists?(:terms, :sources, column: :source_id)).to be(true)
  end

  it 'restores the legacy ownership column from the current source on rollback', :aggregate_failures do
    connection.add_foreign_key(:terms, :sources)
    connection.execute('INSERT INTO terms (source_id, user_id) VALUES (1, NULL), (1, 10)')
    migrate(:up)
    connection.execute('UPDATE sources SET user_id = 20 WHERE id = 1')

    migrate(:down)

    expect(connection.select_values('SELECT user_id FROM terms ORDER BY id')).to eq([20, 20])
    expect(connection.column_exists?(:terms, :source_id, null: true)).to be(true)
    expect(connection.index_exists?(:terms, :user_id)).to be(true)
    expect(connection.foreign_key_exists?(:terms, :sources, column: :source_id)).to be(true)
  end

  def migrate(direction)
    connection.transaction(requires_new: true) do
      ActiveRecord::Migration.suppress_messages { described_class.migrate(direction) }
    end
  end
end
