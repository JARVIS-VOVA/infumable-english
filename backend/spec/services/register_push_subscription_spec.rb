# frozen_string_literal: true

RSpec.describe RegisterPushSubscription do
  let(:subscription) { create(:push_subscription, device_name: 'Private device') }
  let(:next_user) { create(:user) }
  let(:attributes) do
    { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }
  end

  it 'rebinds the browser using both keys while preserving private history' do
    delivery = subscription.push_notification_deliveries.create!(
      user: subscription.user, title: 'Private word', body: 'Secret', url: '/terms', status: 'sent', sent_at: Time.current
    )
    old_user = subscription.user
    subscription.record_delivery_failure!(error_message: 'old error')

    registered = described_class.call(user: next_user, attributes: attributes, user_agent: 'New browser')

    expect(registered).to have_attributes(user_id: next_user.id, failure_count: 0, last_delivery_status: nil,
                                        user_agent: 'New browser', enabled: true)
    expect(delivery.reload).to have_attributes(user_id: old_user.id, push_subscription_id: nil)
    expect(next_user.push_notification_deliveries).to be_empty
  end

  %i[p256dh auth].each do |key|
    it "rejects transfer without the matching #{key}" do
      original_user = subscription.user
      attributes[:keys][key] = 'wrong-key'

      expect do
        described_class.call(user: next_user, attributes: attributes, user_agent: nil)
      end.to raise_error(described_class::OwnershipMismatch)
      expect(subscription.reload.user).to eq(original_user)
    end
  end

  it 'rejects transfer without keys' do
    attributes.delete(:keys)

    expect do
      described_class.call(user: next_user, attributes: attributes, user_agent: nil)
    end.to raise_error(described_class::OwnershipMismatch)
  end
end
