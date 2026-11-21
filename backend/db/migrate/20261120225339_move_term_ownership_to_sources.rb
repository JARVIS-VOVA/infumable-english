# frozen_string_literal: true

class MoveTermOwnershipToSources < ActiveRecord::Migration[8.1]
  def up
    lock_ownership_tables
    counts = connection.select_one(<<~SQL)
      SELECT COUNT(*) FILTER (WHERE terms.source_id IS NULL) AS missing_source,
             COUNT(*) FILTER (WHERE terms.source_id IS NOT NULL AND sources.id IS NULL) AS orphaned_source,
             COUNT(*) FILTER (WHERE terms.user_id IS NOT NULL AND terms.user_id <> sources.user_id) AS conflicting_owner
      FROM terms
      LEFT JOIN sources ON sources.id = terms.source_id
    SQL

    if counts.values.any?(&:positive?)
      details = counts.map { |reason, count| "#{reason}=#{count}" }.join(', ')
      raise "Term ownership migration aborted. Resolve invalid term ownership before retrying (#{details})."
    end

    change_column_null :terms, :source_id, false
    remove_reference :terms, :user, index: true
  end

  def down
    lock_ownership_tables
    add_reference :terms, :user, index: true
    execute <<~SQL
      UPDATE terms
      SET user_id = sources.user_id
      FROM sources
      WHERE sources.id = terms.source_id
    SQL
    change_column_null :terms, :source_id, true
  end

  private

  def lock_ownership_tables
    # NOTE: Rails holds these locks through the PostgreSQL DDL transaction.
    execute 'LOCK TABLE sources IN SHARE MODE'
    execute 'LOCK TABLE terms IN ACCESS EXCLUSIVE MODE'
  end
end
