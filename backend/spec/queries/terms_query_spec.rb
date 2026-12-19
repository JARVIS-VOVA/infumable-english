# frozen_string_literal: true

require 'rails_helper'

RSpec.describe TermsQuery, type: :model do
  describe '#call' do
    let(:current_user) { create(:user) }
    let(:other_user) { create(:user) }
    let(:current_user_source) { Source.create!(user: current_user, title: 'Current user source') }
    let(:second_source) { Source.create!(user: current_user, title: 'Second source') }
    let(:other_user_source) { Source.create!(user: other_user, title: 'Other user source') }

    it 'defaults to current user, sorts by priority desc and created_at desc' do
      oldest = current_user_source.terms.create!(phrase: 'oldest', priority: 2, created_at: 2.days.ago)
      newest = current_user_source.terms.create!(phrase: 'newest', priority: 2, created_at: 1.day.ago)
      top = current_user_source.terms.create!(phrase: 'top', priority: 5)
      other_user_source.terms.create!(phrase: 'foreign', priority: 99)

      result = described_class.new(current_user: current_user).call

      expect(result.pluck(:id)).to eq([top.id, newest.id, oldest.id])
    end

    it 'filters by source without truncating the scope before pagination' do
      22.times do |n|
        current_user_source.terms.create!(phrase: "source-term-#{n}", priority: 1)
      end
      second_source.terms.create!(phrase: 'second-source-term', priority: 1)

      result = described_class.new(current_user: current_user, options: { source_id: current_user_source.id }).call

      expect(result.count).to eq(22)
      expect(result.pluck(:source_id).uniq).to eq([current_user_source.id])
    end

    it 'does not expose another users terms through an explicit user filter' do
      current_user_source.terms.create!(phrase: 'mine')
      other_user_source.terms.create!(phrase: 'private')

      result = described_class.new(current_user: current_user, options: { user_id: other_user.id }).call

      expect(result).to be_empty
    end

    it 'filters by search across phrase and meaning case-insensitively' do
      phrase_match = current_user_source.terms.create!(phrase: 'Hello there', meaning: 'привіт')
      meaning_match = current_user_source.terms.create!(phrase: 'greeting', meaning: 'HELLO friend')
      current_user_source.terms.create!(phrase: 'goodbye', meaning: 'бувай')
      other_user_source.terms.create!(phrase: 'hello foreign')

      result = described_class.new(current_user: current_user, options: { search: 'hello' }).call

      expect(result.pluck(:id)).to contain_exactly(phrase_match.id, meaning_match.id)
    end

    it 'treats search wildcard characters literally and ignores blank searches' do
      literal = current_user_source.terms.create!(phrase: '50% off', meaning: 'discount')
      current_user_source.terms.create!(phrase: '500 off', meaning: 'discount')

      result = described_class.new(current_user: current_user, options: { search: '%' }).call
      expect(result.pluck(:id)).to eq([literal.id])

      blank = described_class.new(current_user: current_user, options: { search: '   ' }).call
      expect(blank.count).to eq(2)
    end

    it 'filters by learnt when key exists in options' do
      learnt_term = current_user_source.terms.create!(phrase: 'learnt', priority: 1, learnt_at: 1.day.ago)
      current_user_source.terms.create!(phrase: 'new', priority: 1)

      result = described_class.new(current_user: current_user, options: { learnt: true }).call

      expect(result.pluck(:id)).to eq([learnt_term.id])
    end
  end
end
