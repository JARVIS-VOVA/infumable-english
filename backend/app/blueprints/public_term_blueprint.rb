# frozen_string_literal: true

class PublicTermBlueprint < Blueprinter::Base
  identifier :id

  fields :phrase, :meaning, :priority, :source_id, :observed_frequency
end
