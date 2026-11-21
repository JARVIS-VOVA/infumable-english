# frozen_string_literal: true

require 'rails_helper'

RSpec.describe SourceProcessor do
  describe '#call' do
    let(:user) { create(:user) }
    let(:source) { Source.create!(user: user, title: 'Words') }

    it 'creates new terms from normalized words' do
      source.terms.create!(phrase: 'hello', meaning: nil, priority: 1)

      described_class.new(text: 'Hello world hello', source_id: source.id).call

      expect(source.terms.pluck(:phrase)).to match_array(%w[hello World])
      expect(source.terms.find_by(phrase: 'World')&.observed_frequency).to eq(1)
    end

    it 'keeps internal apostrophes, distinct word forms, names and frequent words' do
      text = "I’m Jon’s friend. Don’t, don't, DONʼT. ‘Work’ works worked. Jon, Winterfell, the THE."
      described_class.new(text: text, source_id: source.id).call

      expect(observed_counts).to contain_exactly(
        ["I'm", 1], ["Jon's", 1], ['Friend', 1], ["Don't", 3], ['Work', 1], ['Works', 1], ['Worked', 1],
        ['Jon', 1], ['Winterfell', 1], ['The', 2]
      )
    end

    it 'keeps combining marks and matches canonically equivalent legacy spellings' do
      legacy_phrase = "Cafe\u0301"
      legacy_term = source.terms.create!(phrase: legacy_phrase, priority: 4)
      legacy_term.update_column(:normalized_phrase, nil)
      text = "Café CAFE\u0301 Cafe İ’m i\u0307'm X\u0301 King king\uFE0F ℹ️ a\u20E3 a"

      described_class.new(text: text, source_id: source.id).call

      expect(observed_counts).to contain_exactly(
        [legacy_phrase, 2], ['Cafe', 1], ["İ'm", 2], ["X\u0301", 1], ['King', 2], ['A', 2]
      )
    end

    it 'keeps keys stable across repeated analysis when capitalization expands a letter' do
      processor = described_class.new(text: 'և և Եւ ﬃ Ffi', source_id: source.id)

      2.times { processor.call }

      expect(observed_counts).to contain_exactly(['և', 4], ['Եւ', 2], ['ﬃ', 2], ['Ffi', 2])
    end

    it 'matches long words without imposing an indexed phrase length limit' do
      random = Random.new(42)
      word = Array.new(8_000) { ('a'.ord + random.rand(26)).chr }.join
      term = source.terms.create!(phrase: word)
      processor = described_class.new(text: word.upcase, source_id: source.id)

      2.times { processor.call }

      expect(source.terms.pluck(:id)).to eq([term.id])
      expect(term.reload.observed_frequency).to eq(2)
    end

    it 'starts the count at actual observed occurrences for existing terms' do
      term = source.terms.create!(phrase: 'hello', priority: 4)
      expect(term.observed_frequency).to be_nil

      described_class.new(text: 'Hello world hello', source_id: source.id).call

      expect(term.reload).to have_attributes(observed_frequency: 2, priority: 4)
    end

    it 'accumulates observed frequencies across multiple calls' do
      source.terms.create!(phrase: 'hello', meaning: nil, priority: 1)

      described_class.new(text: 'Hello world hello', source_id: source.id).call
      described_class.new(text: 'hello again', source_id: source.id).call

      expect(source.terms.count).to eq(3)
      expect(source.terms.find_by(phrase: 'hello')&.observed_frequency).to eq(3)
      expect(source.terms.find_by(phrase: 'Again')&.observed_frequency).to eq(1)
    end

    it 'preserves existing meanings' do
      term = source.terms.create!(phrase: 'hello', meaning: 'привіт', priority: 1)

      described_class.new(text: 'hello world', source_id: source.id).call

      term.reload
      expect(term.observed_frequency).to eq(1)
      expect(term.meaning).to eq('привіт')
    end

    it 'adds occurrences to matching legacy cards without changing their spelling, translations or learning state' do
      learnt_at = 1.day.ago.change(usec: 0)
      term = source.terms.create!(phrase: 'DOn’T', meaning: 'не роби', priority: 6, learnt_at: learnt_at)
      other_meaning = source.terms.create!(phrase: 'donʼt', meaning: 'не треба', priority: 2)

      described_class.new(text: "don’t DON'T", source_id: source.id).call

      expect(source.terms.count).to eq(2)
      expect(term.reload).to have_attributes(phrase: 'DOn’T', meaning: 'не роби', observed_frequency: 2, priority: 6,
                                             learnt: true, learnt_at: learnt_at)
      expect(other_meaning.reload).to have_attributes(phrase: 'donʼt', meaning: 'не треба', observed_frequency: 2,
                                                      priority: 2, learnt: false)
    end

    def observed_counts
      source.terms.with_observed_frequency.map { |term| [term.phrase, term.observed_frequency] }
    end
  end
end
