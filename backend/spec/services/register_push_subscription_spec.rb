# frozen_string_literal: true

RSpec.describe RegisterPushSubscription do
  let(:subscription) { create(:push_subscription, device_name: 'Private device') }
  let(:next_user) { create(:user) }
  let(:attributes) do
    { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }
  end

  it 'transfers a disabled subscription using both keys and preserves private history', :aggregate_failures do
    old_user = subscription.user
    subscription.update!(enabled: false)
    delivery = subscription.push_notification_deliveries.create!(
      user: subscription.user, title: 'Private word', body: 'Secret', url: '/terms',
      status: 'sent', sent_at: Time.current, notification_type: 'test'
    )

    registered = described_class.call(user: next_user, attributes: attributes, user_agent: 'New browser')

    expect(registered).to have_attributes(user_id: next_user.id, user_agent: 'New browser', enabled: true)
    expect(registered[:device_name]).to be_nil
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

  context 'when the same account registers an existing endpoint' do
    %i[p256dh auth].each do |key|
      it "rejects replacing the #{key} for a known endpoint" do
        modified = attributes.deep_merge(keys: { key => attributes_for(:push_subscription).fetch(key) })

        expect do
          described_class.call(user: subscription.user, attributes: modified, user_agent: nil)
        end.to raise_error(described_class::OwnershipMismatch)
        expect(subscription.reload).to have_attributes(key => attributes[:keys][key])
      end
    end

    it 'accepts both existing keys and preserves the device name when re-enabling' do
      subscription.update!(enabled: false)
      registered = described_class.call(user: subscription.user, attributes: attributes, user_agent: nil)

      expect(registered).to have_attributes(device_name: 'Private device', enabled: true)
    end
  end
end
