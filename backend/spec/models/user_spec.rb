# frozen_string_literal: true

RSpec.describe User, type: :model do
  describe 'associations' do
    it { should have_many(:terms).through(:sources) }

    it 'deletes terms through their sources when the account is destroyed' do
      user = create(:user)
      source = user.sources.create!(title: 'My source')
      term = source.terms.create!(phrase: 'hello')
      other_term = create(:user).sources.create!(title: 'Another source').terms.create!(phrase: 'hi')

      expect { user.destroy! }.to change { Term.exists?(term.id) }.from(true).to(false)
      expect(Term.exists?(other_term.id)).to be(true)
    end
  end

  describe 'validations' do
    it { should validate_presence_of(:email) }
    it { should validate_presence_of(:username) }
    it { should validate_uniqueness_of(:email).ignoring_case_sensitivity }
    it { should validate_uniqueness_of(:username).ignoring_case_sensitivity }

    it 'rejects unknown time zones and out-of-range hours' do
      user = build(:user, notification_time_zone: 'Unknown/Zone', notification_allowed_start_hour: -1,
                          notification_allowed_end_hour: 24)

      expect(user).not_to be_valid
      expect(user.errors.attribute_names).to include(:notification_time_zone, :notification_allowed_start_hour,
                                                     :notification_allowed_end_hour)
    end

    it 'rejects blank time zones' do
      expect(build(:user, notification_time_zone: '')).not_to be_valid
    end

    it 'rejects fractional intervals even when they round down to a supported hour' do
      expect(build(:user, notification_interval_hours: 1.5)).not_to be_valid
    end
  end

  describe '#notifications_allowed_now?' do
    let(:user) { build(:user, notification_time_zone: 'Europe/Kyiv') }

    it 'uses the user time zone and includes the start but excludes the end' do
      results = [6, 7, 18, 19].map do |utc_hour|
        user.notifications_allowed_now?(Time.utc(2026, 1, 15, utc_hour))
      end

      expect(results).to eq([false, true, true, false])
    end

    it 'respects daylight saving time' do
      expect(user.notifications_allowed_now?(Time.utc(2026, 7, 15, 6))).to be(true)
    end

    it 'supports a window spanning midnight' do
      user.assign_attributes(notification_allowed_start_hour: 22, notification_allowed_end_hour: 6)

      expect([21, 22, 2, 6].map do |hour|
        user.notifications_allowed_now?(Time.find_zone!('Europe/Kyiv').local(2026, 1, 15, hour))
      end).to eq([false, true, true, false])
    end

    it 'treats equal hours as an all-day window' do
      user.assign_attributes(notification_allowed_start_hour: 9, notification_allowed_end_hour: 9)

      expect(user.notifications_allowed_now?(Time.utc(2026, 1, 15, 0))).to be(true)
    end

    it 'never allows notifications when disabled' do
      user.notifications_enabled = false

      expect(user.notifications_allowed_now?(Time.utc(2026, 1, 15, 12))).to be(false)
    end

    it 'never allows scheduled notifications while paused' do
      user.notifications_paused = true

      expect(user.notifications_allowed_now?(Time.utc(2026, 1, 15, 12))).to be(false)
    end
  end
end
