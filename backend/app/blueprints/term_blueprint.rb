# frozen_string_literal: true

class TermBlueprint < PublicTermBlueprint
  fields :learnt, :learnt_at, :content_version, :learning_score, :success_count, :next_review_at, :next_review_kind
  field :automatic_translation

  field :learning_threshold do |term, _options|
    RecallRules.new(term).threshold
  end

  view :dictionary do
    field :learning_snapshot do |term, options|
      RecallSnapshot.issue(source: options.fetch(:source), term: term, channel: 'dictionary')
    end
  end
end
