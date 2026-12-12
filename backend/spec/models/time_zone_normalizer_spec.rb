# frozen_string_literal: true

RSpec.describe TimeZoneNormalizer do
  describe '.normalize' do
    let(:timezone) { instance_double(TZInfo::Timezone, canonical_identifier: 'Canonical/Zone') }

    before do
      allow(TZInfo::Timezone).to receive(:get).with('Legacy/Zone').and_return(timezone)
    end

    it 'keeps the submitted identifier when Rails recognizes it but not its canonical identifier' do
      allow(ActiveSupport::TimeZone).to receive(:[]).with('Canonical/Zone').and_return(nil)
      allow(ActiveSupport::TimeZone).to receive(:[]).with('Legacy/Zone').and_return(timezone)

      expect(described_class.normalize('Legacy/Zone')).to eq('Legacy/Zone')
    end

    it 'falls back to UTC when Rails does not recognize either identifier', :aggregate_failures do
      allow(ActiveSupport::TimeZone).to receive(:[]).with('Canonical/Zone').and_return(nil)
      allow(ActiveSupport::TimeZone).to receive(:[]).with('Legacy/Zone').and_return(nil)
      allow(Rails.logger).to receive(:warn)

      expect(described_class.normalize('Legacy/Zone')).to eq('UTC')
      expect(Rails.logger).to have_received(:warn).with(include('Legacy/Zone'))
    end
  end
end
