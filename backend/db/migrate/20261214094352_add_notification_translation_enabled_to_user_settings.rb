# frozen_string_literal: true

class AddNotificationTranslationEnabledToUserSettings < ActiveRecord::Migration[8.1]
  def change
    add_column :user_settings, :notification_translation_enabled, :boolean, default: false, null: false
  end
end
