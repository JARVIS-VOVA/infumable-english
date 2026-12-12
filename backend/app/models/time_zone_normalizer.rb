# frozen_string_literal: true

class TimeZoneNormalizer
  FALLBACK = 'UTC'

  def self.normalize(value)
    return FALLBACK unless value.is_a?(String) && value.present?

    identifier = value.strip
    zone = TZInfo::Timezone.get(identifier)
    canonical_identifier = zone.canonical_identifier
    return FALLBACK if canonical_identifier == 'Etc/UTC'

    return canonical_identifier if ActiveSupport::TimeZone[canonical_identifier]
    return identifier if ActiveSupport::TimeZone[identifier]

    fallback(identifier)
  rescue TZInfo::InvalidTimezoneIdentifier
    fallback(value)
  end

  def self.fallback(value)
    Rails.logger.warn("Unrecognized time zone; using UTC (received: #{value.to_s.truncate(100).inspect})")
    FALLBACK
  end
  private_class_method :fallback
end
