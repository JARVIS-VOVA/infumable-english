# frozen_string_literal: true

class SourceBlueprint < Blueprinter::Base
  identifier :id

  fields :title, :is_public, :user_id, :target_language, :settings_revision, :created_at, :updated_at

  field :author_username do |source, _options|
    source.user.username
  end

  field :terms_count do |source, options|
    options.fetch(:terms_count) do
      source.has_attribute?(:terms_count) ? source[:terms_count].to_i : source.terms.size
    end
  end

  view :owner do
    field :push_enabled
  end

  view :with_terms do
    include_view :owner

    association :terms, blueprint: TermBlueprint do |source, _options|
      source.terms.in_source_order.with_observed_frequency
    end
  end
end
