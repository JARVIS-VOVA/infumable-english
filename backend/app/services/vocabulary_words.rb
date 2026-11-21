# frozen_string_literal: true

module VocabularyWords
  # NOTE: Keep already imported Cyrillic Tje keys compatible with Ruby 3.4's Unicode tables.
  CAPITAL_TJE = "\u1C89"
  SMALL_TJE = "\u1C8A"
  LETTER = /[\p{L}#{CAPITAL_TJE}#{SMALL_TJE}]/
  PART = /#{LETTER}(?:#{LETTER}|\p{M})*/
  WORD = /#{PART}(?:'#{PART})*/
  EMOJI = /\p{Emoji}/
  DECORATIVE_MARK = /[\p{Variation_Selector}\p{Me}]/

  def self.key(text)
    text.unicode_normalize(:nfc).downcase.tr(CAPITAL_TJE, SMALL_TJE).tr('’‘ʼ', "'").unicode_normalize(:nfc)
  end

  def self.capitalize(word)
    word.capitalize.sub(/\A#{SMALL_TJE}/, CAPITAL_TJE)
  end
end
