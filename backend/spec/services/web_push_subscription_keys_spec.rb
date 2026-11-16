# frozen_string_literal: true

RSpec.describe WebPushSubscriptionKeys do
  describe '.valid_public_key?' do
    it 'accepts a real browser public key with or without padding' do
      key = WebPush.generate_key.public_key

      expect(described_class.valid_public_key?(key)).to be(true)
      expect(described_class.valid_public_key?(Base64.urlsafe_encode64(Base64.urlsafe_decode64(key)))).to be(true)
    end

    [nil, [], '', '*invalid*', 'a', 'a' * 89, Base64.urlsafe_encode64('short')].each do |key|
      it "rejects malformed key #{key.inspect}" do
        expect(described_class.valid_public_key?(key)).to be(false)
      end
    end

    it 'rejects uncompressed points that are not on the P-256 curve' do
      key = Base64.urlsafe_encode64("\x04".b + "\xff".b * 64)

      expect(described_class.valid_public_key?(key)).to be(false)
    end

    it 'rejects a public key with the wrong point format' do
      key = Base64.urlsafe_encode64("\x03".b + "\x01".b * 64)

      expect(described_class.valid_public_key?(key)).to be(false)
    end
  end

  describe '.valid_auth?' do
    it 'requires a base64url-encoded 16-byte secret' do
      expect(described_class.valid_auth?(Base64.urlsafe_encode64(Random.bytes(16)))).to be(true)
      expect(described_class.valid_auth?(Base64.urlsafe_encode64(Random.bytes(15)))).to be(false)
    end
  end
end
