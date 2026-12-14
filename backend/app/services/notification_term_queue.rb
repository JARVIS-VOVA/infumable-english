# frozen_string_literal: true

class NotificationTermQueue
  WORKING_SET_SIZE = 10

  def initialize(user)
    @user = user
  end

  def next_card
    candidates = @user.terms.with_learnt_status(false)
                      .order(priority: :desc, id: :asc)
                      .limit(WORKING_SET_SIZE)
                      .to_a
    return if candidates.empty?

    sent_at_by_term = PushNotificationDelivery
                      .where(
                        user_id: @user.id, notification_type: 'term_review', status: 'sent',
                        notifiable_type: 'Term', notifiable_id: candidates.map(&:id)
                      )
                      .group(:notifiable_id)
                      .maximum(:sent_at)

    candidates.min_by do |term|
      [sent_at_by_term.key?(term.id) ? 1 : 0, sent_at_by_term[term.id] || Time.at(0)]
    end
  end
end
