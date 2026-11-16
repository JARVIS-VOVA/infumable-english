# frozen_string_literal: true

class Source < ApplicationRecord
  belongs_to :user

  has_many :terms, dependent: :destroy

  validates :title, presence: true
  validates :is_public, inclusion: { in: [true, false] }

  normalizes :title, with: ->(title) { title&.strip }

  scope :publicly_available, -> { where(is_public: true) }
  scope :with_terms_count, lambda {
    select('sources.*', '(SELECT COUNT(*) FROM terms WHERE terms.source_id = sources.id) AS terms_count')
  }

  def copy_to_user(new_user)
    transaction do
      copied_source = dup
      copied_source.user_id = new_user.id
      copied_source.is_public = false
      copied_source.save!

      terms.find_each do |term|
        copied_source.terms.create!(
          user: new_user,
          phrase: term.phrase,
          meaning: term.meaning,
          priority: term.priority
        )
      end

      copied_source
    end
  end
end
