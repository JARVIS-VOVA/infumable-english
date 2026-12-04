# frozen_string_literal: true

RSpec.describe TranslationBatch do
  let(:owner) { create(:user, translation_language: 'uk') }
  let(:source) { owner.sources.create!(title: 'Dictionary') }

  def batch_for(*terms)
    snapshot = described_class.capture(source: source, term_ids: terms.map(&:id))
    described_class.new(source: source, snapshot: snapshot)
  end

  it 'sends selected untranslated cards and preserves their saved spelling', :aggregate_failures do
    bank = source.terms.create!(phrase: 'Bank')
    legacy = source.terms.create!(phrase: "Don't")
    translated = source.terms.create!(phrase: 'Shore', meaning: 'берег')
    unselected = source.terms.create!(phrase: 'Water')
    other = create(:user).sources.create!(title: 'Other dictionary').terms.create!(phrase: 'Other')
    source.terms.where(id: legacy.id).update_all(['meaning = ?', "\t "])

    result = batch_for(bank, legacy, bank, translated, other).call do |language, phrases|
      expect(language).to eq('uk')
      expect(phrases).to eq(bank.id => 'Bank', legacy.id => "Don't")
      { bank.id => ' банк ', legacy.id => 'не роби', unselected.id => 'вода', other.id => 'інше' }
    end

    expect(result).to eq(bank.id => :applied, legacy.id => :applied)
    expect([bank, legacy, translated, unselected, other].map { |term| term.reload.meaning })
      .to eq(['банк', 'не роби', 'берег', nil, nil])
  end

  it 'rechecks actual changes to the phrase and eligibility before sending' do
    same_word = source.terms.create!(phrase: 'Polish')
    renamed = source.terms.create!(phrase: 'Bank')
    translated = source.terms.create!(phrase: 'Stone')
    batch = batch_for(same_word, renamed, translated)
    same_word.update_card(phrase: 'polish')
    renamed.update_card(phrase: 'Shore')
    translated.update_card(meaning: 'камінь')

    result = batch.call do |_language, phrases|
      expect(phrases).to eq(same_word.id => 'Polish')
      { same_word.id => 'польський' }
    end

    expect(result).to eq(same_word.id => :applied, renamed.id => :skipped, translated.id => :skipped)
  end

  it 'applies the latest translation writes but skips a replaced record', :aggregate_failures do
    manual = source.terms.create!(phrase: 'Bank')
    edited = source.terms.create!(phrase: 'Shore')
    deleted = source.terms.create!(phrase: 'Water')
    ready = source.terms.create!(phrase: 'Stone', learnt_at: 1.day.ago, success_count: 4, last_reviewed_at: 1.day.from_now)

    result = batch_for(manual, edited, deleted, ready).call do
      expect(Source.current_transaction).not_to be_open
      manual.update_card({ meaning: 'установа' })
      edited.update_card({ phrase: 'shore' })
      source.with_learning_lock do
        deleted.destroy!
        source.terms.create!(id: deleted.id, created_at: deleted.created_at + 1.second, phrase: 'Water')
      end
      { manual.id => 'банк', edited.id => 'берег', deleted.id => 'вода', ready.id => 'камінь' }
    end

    expect(result).to eq(manual.id => :applied, edited.id => :applied, deleted.id => :skipped, ready.id => :applied)
    expect([manual.reload.meaning, edited.reload.meaning, source.terms.find(deleted.id).meaning])
      .to eq(['банк', 'берег', nil])
    expect(ready.reload).to have_attributes(meaning: 'камінь', learnt_at: nil,
                                            success_count: 0, last_reviewed_at: nil)
  end

  it 'uses the language captured for the batch and the new language for a fresh selection' do
    old_term = source.terms.create!(phrase: 'Bank')
    new_term = source.terms.create!(phrase: 'River')
    old_batch = batch_for(old_term)
    owner.update!(translation_language: ' PL ')

    expect(old_batch.call { |language, _| { old_term.id => language } }).to eq(old_term.id => :applied)
    expect(batch_for(new_term).call { |language, _| { new_term.id => language } }).to eq(new_term.id => :applied)
    expect([old_term.reload.meaning, new_term.reload.meaning]).to eq(%w[uk pl])
  end

  it 'saves the in-flight result after a language change' do
    term = source.terms.create!(phrase: 'Bank')

    result = batch_for(term).call do
      source.with_learning_lock { owner.update!(translation_language: 'pl') }
      { term.id => 'банк' }
    end

    expect(owner.reload.translation_language).to eq('pl')
    expect(result).to eq(term.id => :applied)
    expect(term.reload.meaning).to eq('банк')
  end

  it 'accepts the result through unrelated settings changes and a normalized language no-op' do
    term = source.terms.create!(phrase: 'Bank')

    result = batch_for(term).call do
      source.update!(title: 'New title')
      owner.update!(translation_language: ' UK ')
      { term.id => 'банк' }
    end

    expect(source.reload.title).to eq('New title')
    expect(owner.reload.translation_language).to eq('uk')
    expect(result).to eq(term.id => :applied)
  end

  it 'applies valid partial results and leaves duplicate, missing and malformed meanings blank' do
    duplicate = source.terms.create!(phrase: 'Bank')
    source.terms.create!(phrase: 'bank', meaning: 'банк')
    missing = source.terms.create!(phrase: 'Shore')
    malformed = source.terms.create!(phrase: 'River')
    bad_encoding = source.terms.create!(phrase: 'Brook')
    blank = source.terms.create!(phrase: 'Stream')
    valid = source.terms.create!(phrase: 'Water')

    result = batch_for(duplicate, missing, malformed, bad_encoding, blank, valid).call do
      { duplicate.id => 'банк', malformed.id => "рі\0чка", bad_encoding.id => "\xFF".b,
        blank.id => "\t ", valid.id => 'вода' }
    end

    expect(result).to eq(duplicate.id => :failed, missing.id => :failed, malformed.id => :failed,
                         bad_encoding.id => :failed,
                         blank.id => :failed, valid.id => :applied)
    expect([duplicate, missing, malformed, bad_encoding, blank, valid].map { |term| term.reload.meaning })
      .to eq([nil, nil, nil, nil, nil, 'вода'])
  end

  it 'skips an in-flight result if the source is deleted' do
    term = source.terms.create!(phrase: 'Bank')

    result = batch_for(term).call do
      source.with_learning_lock { source.destroy! }
      { term.id => 'банк' }
    end

    expect(result).to eq(term.id => :skipped)
  end

  it 'rolls back earlier writes when an unexpected error occurs during application' do
    first = source.terms.create!(phrase: 'Bank')
    second = source.terms.create!(phrase: 'Shore')
    translations = { first.id => 'банк', second.id => 'берег' }
    allow(translations).to receive(:fetch).and_call_original
    allow(translations).to receive(:fetch).with(second.id, nil).and_raise(ActiveRecord::RecordNotFound)

    expect { batch_for(first, second).call { translations } }.to raise_error(ActiveRecord::RecordNotFound)
    expect(first.reload).to have_attributes(meaning: nil)
  end

  it 'keeps the last applied result from overlapping requests', :aggregate_failures do
    term = source.terms.create!(phrase: 'Bank')
    first = batch_for(term)
    second = batch_for(term)

    result = first.call do
      expect(second.call { { term.id => 'установа' } }).to eq(term.id => :applied)
      { term.id => 'банк' }
    end

    expect(result).to eq(term.id => :applied)
    expect(first.call { raise 'Provider must not receive a completed card' }).to eq(term.id => :skipped)
    expect(term.reload).to have_attributes(meaning: 'банк')
  end

  it 'does not send a batch from inside a learning transaction' do
    batch = batch_for(source.terms.create!(phrase: 'Bank'))

    expect do
      source.with_learning_lock { batch.call { raise 'Provider must run outside the lock' } }
    end.to raise_error(ArgumentError, 'Translate outside a database transaction')
  end
end
