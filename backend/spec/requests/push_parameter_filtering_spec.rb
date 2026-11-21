# frozen_string_literal: true

RSpec.describe 'Push request parameter filtering' do
  let(:filter) { ActiveSupport::ParameterFilter.new(Rails.application.config.filter_parameters) }

  it 'hides subscription keys and endpoints while keeping unrelated input visible' do
    parameters = {
      'subscription' => { 'endpoint' => 'private-endpoint', 'keys' => { 'auth' => 'secret', 'p256dh' => 'public-key' } },
      'push_subscription' => { 'device_name' => 'Laptop' }
    }

    expect(filter.filter(parameters)).to eq(
      'subscription' => { 'endpoint' => '[FILTERED]', 'keys' => '[FILTERED]' },
      'push_subscription' => { 'device_name' => 'Laptop' }
    )
  end

  it 'also hides endpoints used by logout and deletion requests' do
    expect(filter.filter('push_endpoint' => 'private-endpoint', 'endpoint' => 'private-endpoint')).to eq(
      'push_endpoint' => '[FILTERED]', 'endpoint' => '[FILTERED]'
    )
  end

  it 'filters browser proof from a push review answer' do
    parameters = {
      'subscription' => { 'endpoint' => 'private-endpoint', 'keys' => { 'auth' => 'secret', 'p256dh' => 'public-key' } },
      'answer' => 'remember'
    }

    expect(filter.filter(parameters)).to eq(
      'subscription' => { 'endpoint' => '[FILTERED]', 'keys' => '[FILTERED]' },
      'answer' => 'remember'
    )
  end

  it 'keeps signed review snapshots out of request and attribute logs' do
    expect(filter.filter('snapshot' => 'signed-snapshot')).to eq('snapshot' => '[FILTERED]')
  end
end
