# frozen_string_literal: true

class TermNotificationPayload
  # Even JSON-escaped control characters fit comfortably in a single encrypted
  # push record at this length, leaving room for URLs and metadata.
  MAX_BODY_LENGTH = 300

  class << self
    def for(term)
      card_payload(term)
    end

    def daily_focus
      {
        title: 'Your next 10 words',
        body: 'Tap to preview the next 10 words in your queue.',
        url: '/terms?scope=upcoming',
        tag: 'daily-focus',
        notification_type: 'daily_focus'
      }
    end

    private

    def card_payload(term)
      {
        title: 'Infumable English',
        body: [term.phrase.presence, term.meaning.presence].compact.join(' - ').truncate(MAX_BODY_LENGTH),
        url: "/terms?term_id=#{term.id}",
        tag: "term-#{term.id}",
        notifiable: term,
        notification_type: 'term_card'
      }
    end
  end
end
