# frozen_string_literal: true

class RemoveSolidQueueTablesFromPrimary < ActiveRecord::Migration[8.1]
  QUEUE_TABLES = %i[
    solid_cable_messages
    solid_cache_entries
    solid_queue_blocked_executions
    solid_queue_claimed_executions
    solid_queue_failed_executions
    solid_queue_ready_executions
    solid_queue_recurring_executions
    solid_queue_scheduled_executions
    solid_queue_jobs
    solid_queue_pauses
    solid_queue_processes
    solid_queue_recurring_tasks
    solid_queue_semaphores
  ].freeze

  def up
    QUEUE_TABLES.each do |table|
      drop_table table, if_exists: true
    end
  end

  def down
    raise ActiveRecord::IrreversibleMigration, "Solid Queue now uses the queue database"
  end
end
