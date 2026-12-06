# frozen_string_literal: true

class CreateUserSessions < ActiveRecord::Migration[8.1]
  def change
    create_table :user_sessions do |t|
      t.references :user, null: false, foreign_key: { on_delete: :cascade }
      t.string :browser_name
      t.string :platform_name
      t.datetime :signed_in_at, null: false
      t.datetime :last_active_at, null: false
      t.datetime :expires_at, null: false
      t.datetime :revoked_at
      t.string :refresh_token_digest, null: false

      t.index %i[user_id expires_at], where: 'revoked_at IS NULL'
    end
  end
end
