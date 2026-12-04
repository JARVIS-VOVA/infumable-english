# frozen_string_literal: true

class TermBlueprint < PublicTermBlueprint
  fields :learnt, :learnt_at, :success_count, :last_reviewed_at

  field :learning_threshold do |term, _options|
    term.source.user.learning_threshold
  end

  view :dictionary do
    field :learning_snapshot do |term, options|
      RecallSnapshot.issue(source: options.fetch(:source), term: term, channel: 'dictionary')
    end
  end
end
