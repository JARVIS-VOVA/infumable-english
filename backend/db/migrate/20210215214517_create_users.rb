# frozen_string_literal: true

class CreateUsers < ActiveRecord::Migration[8.0]
  def change
    create_table :users do |t|
      t.string :username
      t.string :email, null: false, default: ''
      t.string :password_digest, null: false
      t.timestamps null: false
    end

    add_index :users, :email, unique: true
    add_index :users, 'LOWER(username)', unique: true, name: 'index_users_on_lower_username'
  end
end
