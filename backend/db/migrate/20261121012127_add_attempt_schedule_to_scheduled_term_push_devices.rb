# frozen_string_literal: true

class AddAttemptScheduleToScheduledTermPushDevices < ActiveRecord::Migration[8.1]
  def change
    change_table :scheduled_term_push_devices, bulk: true do |table|
      table.integer :attempts_count, default: 0, null: false
      table.datetime :next_attempt_at
    end
  end
end
