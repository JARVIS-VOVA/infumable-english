# frozen_string_literal: true

class SourceLearningProgress
  def self.for(source, user)
    counts = source.terms.group(Arel.sql(<<~SQL.squish)).count
      CASE WHEN learnt_at IS NOT NULL THEN 'learnt'
           WHEN next_review_at IS NOT NULL THEN 'learning'
           ELSE 'new' END
    SQL
    local_today = Time.current.in_time_zone(user.notification_time_zone)
    learning_count = counts.fetch('learning') { 0 }
    new_count = counts.fetch('new') { 0 }
    {
      terms_count: counts.values.sum,
      learnt_count: counts.fetch('learnt') { 0 },
      unlearnt_count: learning_count + new_count,
      learning_count: learning_count,
      new_count: new_count,
      review_today_count: source.terms.where(next_review_at: ..local_today.end_of_day).count
    }
  end
end
