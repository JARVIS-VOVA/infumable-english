# frozen_string_literal: true

RSpec.describe Api::V1::SessionsController, type: :controller do
  let(:user) { create(:user) }
  let(:subscription) { create(:push_subscription, user: user) }

  before { sign_in(user) }

  it 'disables only the session browser on logout' do
    other_device = create(:push_subscription, user: user)
    session[:push_subscription_id] = subscription.id

    delete :destroy

    expect(response).to have_http_status(:ok)
    expect(subscription.reload).not_to be_enabled
    expect(other_device.reload).to be_enabled
  end

  it 'supports logout by browser endpoint for existing sessions' do
    delete :destroy, params: { push_endpoint: subscription.endpoint }

    expect(subscription.reload).not_to be_enabled
  end

  it 'cannot disable another account device on logout' do
    other_device = create(:push_subscription)
    session[:push_subscription_id] = other_device.id

    delete :destroy, params: { push_endpoint: other_device.endpoint }

    expect(other_device.reload).to be_enabled
  end

  it 'disables the previous browser binding when another account signs in' do
    next_user = create(:user, password: 'password123')
    session[:push_subscription_id] = subscription.id

    post :create, params: { session: { email: next_user.email, password: 'password123' } }

    expect(response).to have_http_status(:ok)
    expect(subscription.reload).not_to be_enabled
  end
end
