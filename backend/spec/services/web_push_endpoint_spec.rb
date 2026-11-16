# frozen_string_literal: true

RSpec.describe WebPushEndpoint do
  describe '.valid?' do
    %w[
      https://fcm.googleapis.com/fcm/send/token
      https://fcm.googleapis.com/wp/token
      https://updates.push.services.mozilla.com/wpush/v2/token
      https://web.push.apple.com/token
      https://wns2.notify.windows.com/token
    ].each do |endpoint|
      it "accepts browser push endpoint #{endpoint}" do
        expect(described_class.valid?(endpoint)).to be(true)
      end
    end

    [
      nil, '', 'invalid uri', 'http://fcm.googleapis.com/token',
      'https://127.0.0.1/token', 'https://[::1]/token', 'https://localhost/token',
      'https://10.0.0.1/token', 'https://169.254.169.254/token',
      'https://internal.example/token', 'https://fcm.googleapis.com.attacker.example/token',
      'https://evilpush.apple.com/token', 'https://fcm.googleapis.com:8443/token',
      'https://user:password@fcm.googleapis.com/token', 'https://fcm.googleapis.com/token#fragment',
      'https://fcm.googleapis.com', 'https://fcm.googleapis.com/'
    ].each do |endpoint|
      it "rejects unsafe endpoint #{endpoint.inspect}" do
        expect(described_class.valid?(endpoint)).to be(false)
      end
    end
  end
end
