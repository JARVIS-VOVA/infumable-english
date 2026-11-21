# frozen_string_literal: true

class LearningAction < ApplicationRecord
  belongs_to :source
  belongs_to :term, optional: true
end
