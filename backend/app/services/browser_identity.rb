# frozen_string_literal: true

module BrowserIdentity
  def self.browser_name(user_agent)
    case user_agent.to_s
    when /Edg(?:A|iOS)?\// then 'Edge'
    when /CriOS\// then 'Chrome'
    when /FxiOS\// then 'Firefox'
    when /Chrome\// then 'Chrome'
    when /Firefox\// then 'Firefox'
    when /Safari\// then 'Safari'
    end
  end

  def self.platform_name(user_agent)
    case user_agent.to_s
    when /iPhone/ then 'iPhone'
    when /iPad/ then 'iPad'
    when /Android/ then 'Android'
    when /Macintosh|Mac OS X/ then 'macOS'
    when /Windows/ then 'Windows'
    when /Linux/ then 'Linux'
    end
  end
end
