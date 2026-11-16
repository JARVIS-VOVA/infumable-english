# frozen_string_literal: true

class TermNotificationPayload
  # Even JSON-escaped control characters fit comfortably in a single encrypted
  # push record at this length, leaving room for URLs, actions and metadata.
  MAX_BODY_LENGTH = 300

  class << self
    def for(term)
      {
        title: 'Infumable English',
        body: body_for(term),
        url: "/terms?term_id=#{term.id}",
        tag: "term-#{term.id}",
        term: term,
        actions: [
          { action: 'open-term', title: 'Open' },
          { action: 'mark-learnt', title: 'Know it' }
        ]
      }
    end

    private

    def body_for(term)
      [term.phrase.presence, term.meaning.presence].compact.join(' - ').truncate(MAX_BODY_LENGTH)
    end
  end
end
