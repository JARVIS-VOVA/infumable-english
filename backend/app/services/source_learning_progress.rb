# frozen_string_literal: true

class SourceLearningProgress
  # NOTE: Match Ruby's Unicode whitespace for legacy meanings regardless of database collation.
  MEANING_WHITESPACE = "\t\n\v\f\r \u{0085 00A0 1680 2000 2001 2002 2003 2004 2005 2006}" \
                       "\u{2007 2008 2009 200A 2028 2029 202F 205F 3000}"

  def self.for(source)
    terms_count, learnt_count, learning_count, untranslated_count = source.terms.pick(
      Arel.sql('COUNT(*)'),
      Arel.sql('COUNT(learnt_at)'),
      Arel.sql('COUNT(*) FILTER (WHERE learnt_at IS NULL AND last_reviewed_at IS NOT NULL)'),
      Arel.sql('COUNT(*) FILTER (WHERE COALESCE(LENGTH(BTRIM(meaning, ?)), 0) = 0)', MEANING_WHITESPACE)
    )
    unlearnt_count = terms_count - learnt_count

    {
      terms_count:,
      learnt_count:,
      unlearnt_count:,
      learning_count:,
      new_count: unlearnt_count - learning_count,
      untranslated_count:
    }
  end
end
