# This file is auto-generated from the current state of the database. Instead
# of editing this file, please use the migrations feature of Active Record to
# incrementally modify your database, and then regenerate this schema definition.
#
# This file is the source Rails uses to define your schema when running `bin/rails
# db:schema:load`. When creating a new database, `bin/rails db:schema:load` tends to
# be faster and is potentially less error prone than running all of your
# migrations from scratch. Old migrations may fail to apply correctly if those
# migrations use external dependencies or application code.
#
# It's strongly recommended that you check this file into your version control system.

ActiveRecord::Schema[8.1].define(version: 2026_12_24_232230) do
  # These are extensions that must be enabled in order to support this database
  enable_extension "pg_catalog.plpgsql"

  create_table "ai_provider_keys", force: :cascade do |t|
    t.text "api_key"
    t.string "connection_status"
    t.datetime "created_at", null: false
    t.string "default_model", null: false
    t.datetime "last_checked_at"
    t.string "name", null: false
    t.string "provider", null: false
    t.datetime "updated_at", null: false
    t.bigint "user_id", null: false
    t.index ["user_id"], name: "index_ai_provider_keys_on_user_id"
  end

  create_table "push_notification_deliveries", force: :cascade do |t|
    t.text "body", null: false
    t.datetime "created_at", null: false
    t.jsonb "metadata", default: {}, null: false
    t.bigint "notifiable_id"
    t.string "notifiable_type"
    t.string "notification_type", null: false
    t.bigint "push_subscription_id"
    t.datetime "sent_at", null: false
    t.string "status", null: false
    t.string "title", null: false
    t.datetime "updated_at", null: false
    t.string "url", null: false
    t.bigint "user_id", null: false
    t.index ["notifiable_type", "notifiable_id"], name: "index_push_notification_deliveries_on_notifiable"
    t.index ["push_subscription_id", "sent_at"], name: "idx_on_push_subscription_id_sent_at_c202c29792"
    t.index ["user_id", "sent_at"], name: "index_push_notification_deliveries_on_user_id_and_sent_at"
  end

  create_table "push_subscriptions", force: :cascade do |t|
    t.string "auth", null: false
    t.datetime "created_at", null: false
    t.string "device_name"
    t.boolean "enabled", default: true, null: false
    t.text "endpoint", null: false
    t.datetime "last_seen_at", null: false
    t.string "p256dh", null: false
    t.datetime "updated_at", null: false
    t.text "user_agent"
    t.bigint "user_id", null: false
    t.index ["endpoint"], name: "index_push_subscriptions_on_endpoint", unique: true
    t.index ["user_id"], name: "index_push_subscriptions_on_user_id"
  end

  create_table "sources", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.text "description"
    t.string "title", null: false
    t.datetime "updated_at", null: false
    t.bigint "user_id", null: false
    t.index ["user_id"], name: "index_sources_on_user_id"
  end

  create_table "terms", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.datetime "last_reviewed_at"
    t.datetime "learnt_at"
    t.string "meaning"
    t.string "phrase"
    t.bigint "priority", default: 1, null: false
    t.bigint "source_id", null: false
    t.bigint "success_count", default: 0, null: false
    t.datetime "updated_at", null: false
    t.index ["phrase"], name: "index_terms_on_phrase", using: :hash
    t.index ["priority"], name: "index_terms_on_priority"
    t.index ["source_id"], name: "index_terms_on_source_id"
  end

  create_table "user_sessions", force: :cascade do |t|
    t.string "browser_name"
    t.datetime "expires_at", null: false
    t.datetime "last_active_at", null: false
    t.string "platform_name"
    t.string "refresh_token_digest", null: false
    t.datetime "revoked_at"
    t.datetime "signed_in_at", null: false
    t.bigint "user_id", null: false
    t.index ["user_id", "expires_at"], name: "index_user_sessions_on_user_id_and_expires_at", where: "(revoked_at IS NULL)"
    t.index ["user_id"], name: "index_user_sessions_on_user_id"
  end

  create_table "user_settings", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.integer "learning_threshold", default: 3, null: false
    t.integer "notification_allowed_end_hour", default: 21, null: false
    t.integer "notification_allowed_start_hour", default: 9, null: false
    t.integer "notification_interval_minutes", default: 60, null: false
    t.boolean "notification_translation_enabled", default: true, null: false
    t.boolean "notifications_enabled", default: true, null: false
    t.string "time_zone", default: "UTC", null: false
    t.string "translation_language"
    t.datetime "updated_at", null: false
    t.bigint "user_id", null: false
    t.index ["user_id"], name: "index_user_settings_on_user_id", unique: true
  end

  create_table "users", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "email", default: "", null: false
    t.string "password_digest", null: false
    t.datetime "updated_at", null: false
    t.string "username"
    t.index "lower((username)::text)", name: "index_users_on_lower_username", unique: true
    t.index ["email"], name: "index_users_on_email", unique: true
  end

  add_foreign_key "ai_provider_keys", "users", on_delete: :cascade
  add_foreign_key "push_notification_deliveries", "push_subscriptions", on_delete: :nullify
  add_foreign_key "push_notification_deliveries", "users"
  add_foreign_key "push_subscriptions", "users"
  add_foreign_key "sources", "users"
  add_foreign_key "terms", "sources"
  add_foreign_key "user_sessions", "users", on_delete: :cascade
  add_foreign_key "user_settings", "users", on_delete: :cascade
end
