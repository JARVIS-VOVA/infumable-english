# frozen_string_literal: true

RSpec.describe TranslationProviderKeyVerification do
  let(:http) { instance_double(Net::HTTP).as_null_object }

  before { allow(Net::HTTP).to receive(:new).and_return(http) }

  providers = {
    'groq' => ['api.groq.com', '/openai/v1/models', { object: 'list', data: [{ object: 'model', id: 'demo-model' }] }],
    'openrouter' => ['openrouter.ai', '/api/v1/key', { data: { label: 'demo-key', is_management_key: false } }]
  }
  providers.each do |provider, (host, path, body)|
    it "verifies #{provider} with a TLS GET and the submitted key", :aggregate_failures do
      stub_json_response(body.to_json)

      expect(described_class.call(provider, 'test-api-key')).to eq(:verified)
      expect(Net::HTTP).to have_received(:new).with(host, 443, nil)
      expect(http).to have_received(:use_ssl=).with(true)
      expect(http).to have_received(:verify_mode=).with(OpenSSL::SSL::VERIFY_PEER)
      expect(http).to have_received(:max_retries=).with(0)
      expect(http).to have_received(:request).once do |request|
        expect(request).to be_a(Net::HTTP::Get)
        expect(request.path).to eq(path)
        expect(request['Authorization']).to eq('Bearer test-api-key')
      end
    end
  end

  it 'verifies a Claude key against the supported model without generating a message', :aggregate_failures do
    model = TranslationProvider::CLAUDE_MODEL
    stub_json_response({ type: 'model', id: model }.to_json)

    expect(described_class.call('anthropic', 'test-api-key')).to eq(:verified)
    expect(Net::HTTP).to have_received(:new).with('api.anthropic.com', 443, nil)
    expect(http).to have_received(:request).once do |request|
      expect(request).to be_a(Net::HTTP::Get)
      expect(request.path).to eq("/v1/models/#{model}")
      expect(request['x-api-key']).to eq('test-api-key')
      expect(request['anthropic-version']).to eq(TranslationProvider::ANTHROPIC_VERSION)
      expect(request['Authorization']).to be_nil
    end
  end

  [Net::HTTPUnauthorized, Net::HTTPForbidden].each do |response_class|
    it "classifies #{response_class} as a rejected key" do
      allow(http).to receive(:request).and_yield(response_class.new('1.1', '4xx', 'Do not report provider content'))

      expect(described_class.call('groq', 'test-api-key')).to eq(:rejected)
    end
  end

  [Net::HTTPFound, Net::HTTPTooManyRequests, Net::HTTPInternalServerError].each do |response_class|
    it "classifies #{response_class} as unavailable without another request", :aggregate_failures do
      allow(http).to receive(:request).and_yield(response_class.new('1.1', 'xxx', 'Do not report provider content'))

      expect(described_class.call('openrouter', 'test-api-key')).to eq(:unavailable)
      expect(http).to have_received(:request).once
    end
  end

  it 'classifies transport failures without returning exception details' do
    allow(http).to receive(:request).and_raise(Net::ReadTimeout, 'Do not report transport details')

    expect(described_class.call('groq', 'test-api-key')).to eq(:unavailable)
  end

  it 'rejects keys that cannot be used for inference', :aggregate_failures do
    stub_json_response({ data: { is_management_key: true } }.to_json)
    expect(described_class.call('openrouter', 'test-api-key')).to eq(:restricted)

    stub_json_response({ data: { is_management_key: false, is_provisioning_key: true } }.to_json)
    expect(described_class.call('openrouter', 'test-api-key')).to eq(:restricted)
  end

  it 'ignores successful responses with malformed, unexpected, or oversized content', :aggregate_failures do
    stub_json_response('<html/>', content_type: 'text/html')
    expect(described_class.call('groq', 'test-api-key')).to eq(:unavailable)

    stub_json_response('invalid JSON')
    expect(described_class.call('groq', 'test-api-key')).to eq(:unavailable)

    stub_json_response({ object: 'list', data: ['unexpected model shape'] }.to_json)
    expect(described_class.call('groq', 'test-api-key')).to eq(:unavailable)

    stub_json_response({ data: { label: 'unverified' } }.to_json)
    expect(described_class.call('openrouter', 'test-api-key')).to eq(:unavailable)

    stub_json_response(' ' * (described_class::MAX_RESPONSE_BYTES + 1))
    expect(described_class.call('openrouter', 'test-api-key')).to eq(:unavailable)
  end

  def stub_json_response(body, content_type: 'application/json')
    response = Net::HTTPOK.new('1.1', '200', 'OK')
    response['Content-Type'] = content_type
    allow(response).to receive(:read_body).and_yield(body)
    allow(http).to receive(:request).and_yield(response)
  end
end
