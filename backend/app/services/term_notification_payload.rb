# frozen_string_literal: true

class TermNotificationPayload
  # Even JSON-escaped control characters fit comfortably in a single encrypted
  # push record at this length, leaving room for URLs, actions and metadata.
  MAX_BODY_LENGTH = 300

  class << self
    def for(term, snapshot: nil, subscription: nil)
      review = RecallSnapshot.read(snapshot)
      if subscription&.enabled? && review&.channel == 'push' &&
         review.matches?(subscription.user, term.source, term.id)
        return review_payload(
          term, review.presentation_id, snapshot,
          include_translation: subscription.user.notification_translation_enabled?
        )
      end

      card_payload(term)
    end

    def feedback(term)
      card_payload(term).merge(tag: "feedback-#{term.id}", notification_type: 'recall_feedback')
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

    def review_payload(term, presentation_id, snapshot, include_translation:)
      card_payload(term).merge(
        body: review_body(term, include_translation),
        url: "/terms?term_id=#{term.id}&push_review=#{presentation_id}",
        tag: "review-#{presentation_id}",
        notification_type: 'term_review',
        metadata: { presentation_id: presentation_id, snapshot: snapshot },
        actions: [
          { action: 'remember', title: 'Remember' },
          { action: 'forgot', title: 'Forgot' }
        ]
      )
    end

    def review_body(term, include_translation)
      text =
        if include_translation
          [term.phrase.presence, term.meaning.presence].compact.join(' - ')
        else
          term.phrase.presence || term.meaning
        end
      text.truncate(MAX_BODY_LENGTH)
    end
  end
end
