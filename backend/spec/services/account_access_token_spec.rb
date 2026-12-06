# frozen_string_literal: true

require 'active_support/testing/time_helpers'

RSpec.describe AccountAccessToken do
  include ActiveSupport::Testing::TimeHelpers

  let(:user_session) { Struct.new(:id, :user_id).new(12, 34) }
  let(:token) { described_class.issue(user_session) }

  it 'verifies the signature and returns the account and session identifiers' do
    expect(described_class.read(token)).to include('sub' => '34', 'sid' => '12')

    payload, = JWT.decode(token, nil, false)
    forged = JWT.encode(payload, SecureRandom.random_bytes(32), 'HS256')
    expect(described_class.read(forged)).to be_nil
  end

  it 'rejects the token at the end of its access period' do
    expect(described_class.read(token)).to be_present
    travel described_class::LIFETIME
    expect(described_class.read(token)).to be_nil
  end

  it 'requires the configured algorithm, issuer, audience and claims', :aggregate_failures do
    payload, = JWT.decode(token, nil, false)
    key = Rails.application.key_generator.generate_key('account access JWT v1', 32)

    expect(described_class.read(JWT.encode(payload, key, 'HS384'))).to be_nil
    expect(described_class.read(JWT.encode(payload.except('sid'), key, 'HS256'))).to be_nil
    expect(described_class.read(JWT.encode(payload.merge('aud' => 'other'), key, 'HS256'))).to be_nil
    expect(described_class.read(JWT.encode(payload.merge('iss' => 'other'), key, 'HS256'))).to be_nil
  end
end
