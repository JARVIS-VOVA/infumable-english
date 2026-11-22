# frozen_string_literal: true

RSpec.describe TranslationBatch do
  let(:source) { create(:user).sources.create!(title: 'Dictionary', target_language: 'uk') }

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
    expect([bank, legacy, translated, unselected, other].map(&:automatic_translation?)).to eq([true, true, false, false, false])
  end

  it 'rechecks exact spelling, translation and semantic content version before sending' do
    case_edit = source.terms.create!(phrase: 'Polish')
    phrase_edit = source.terms.create!(phrase: 'Bank')
    translated = source.terms.create!(phrase: 'Stone')
    batch = batch_for(case_edit, phrase_edit, translated)
    case_edit.update_card({ phrase: 'polish' })
    phrase_edit.update_card({ phrase: 'Shore' })
    phrase_edit.update_card({ phrase: 'Bank' })
    translated.update_card({ meaning: 'камінь' })

    result = batch.call { raise 'Provider must not receive stale cards' }

    expect(case_edit.reload.content_version).to eq(0)
    expect(result).to eq(case_edit.id => :skipped, phrase_edit.id => :skipped, translated.id => :skipped)
  end

  it 'keeps concurrent edits and resets progress only on the card receiving a translation', :aggregate_failures do
    manual = source.terms.create!(phrase: 'Bank')
    edited = source.terms.create!(phrase: 'Shore')
    deleted = source.terms.create!(phrase: 'Water')
    ready = source.terms.create!(phrase: 'Stone', learnt_at: 1.day.ago, learning_score: 3,
                                 success_count: 4, next_review_at: 1.day.from_now)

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

    expect(result).to eq(manual.id => :skipped, edited.id => :skipped, deleted.id => :skipped, ready.id => :applied)
    expect([manual.reload.meaning, edited.reload.meaning, source.terms.find(deleted.id).meaning])
      .to eq(['установа', nil, nil])
    expect(manual).not_to be_automatic_translation
    expect(ready.reload).to have_attributes(meaning: 'камінь', automatic_translation: true, content_version: 1, learnt_at: nil,
                                            learning_score: 0, success_count: 0, next_review_at: nil)
  end

  it 'skips the old batch before sending and uses the new language for a fresh selection' do
    term = source.terms.create!(phrase: 'Bank')
    batch = batch_for(term)
    source.with_learning_lock { source.update!(target_language: ' PL ') }

    expect(batch.call { raise 'Provider must not receive a batch for the old language' }).to eq(term.id => :skipped)
    result = batch_for(term).call do |language, _phrases|
      expect(language).to eq('pl')
      { term.id => 'bank' }
    end
    expect(result).to eq(term.id => :applied)
  end

  it 'discards an in-flight result if the language changed and then changed back' do
    term = source.terms.create!(phrase: 'Bank')

    result = batch_for(term).call do
      source.with_learning_lock { source.update!(target_language: 'pl') }
      source.with_learning_lock { source.update!(target_language: 'uk') }
      { term.id => 'банк' }
    end

    expect(source.reload).to have_attributes(target_language: 'uk', target_language_revision: 2)
    expect(result).to eq(term.id => :skipped)
    expect(term.reload.meaning).to be_nil
  end

  it 'accepts the result through unrelated settings changes and a normalized language no-op' do
    term = source.terms.create!(phrase: 'Bank')

    result = batch_for(term).call do
      source.with_learning_lock { source.update!(title: 'New title', push_enabled: true, target_language: ' UK ') }
      { term.id => 'банк' }
    end

    expect(source.reload).to have_attributes(target_language_revision: 0, settings_revision: 1)
    expect(result).to eq(term.id => :applied)
  end

  [nil, 'ca-ES-valencia'].each do |language|
    it "skips the provider when the stored language is #{language.inspect}" do
      source.update_columns(target_language: language)
      term = source.terms.create!(phrase: 'Bank')

      expect(batch_for(term).call { raise 'Provider requires a valid target language' }).to eq(term.id => :skipped)
    end
  end

  it 'uses the normalized equivalent of a supported legacy language code' do
    source.update_columns(target_language: 'pt-BR')
    term = source.terms.create!(phrase: 'Bank')

    result = batch_for(term).call do |language, _phrases|
      expect(language).to eq('pt-br')
      { term.id => 'banco' }
    end

    expect(result).to eq(term.id => :applied)
    expect(source.reload.target_language).to eq('pt-BR')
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
    expect(source.terms.where(automatic_translation: true).pluck(:id)).to eq([valid.id])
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
    expect(first.reload).to have_attributes(meaning: nil, automatic_translation: false, content_version: 0)
  end

  it 'applies one result for overlapping requests and skips completed cards on retry', :aggregate_failures do
    term = source.terms.create!(phrase: 'Bank')
    first = batch_for(term)
    second = batch_for(term)

    result = first.call do
      expect(second.call { { term.id => 'установа' } }).to eq(term.id => :applied)
      { term.id => 'банк' }
    end

    expect(result).to eq(term.id => :skipped)
    expect(first.call { raise 'Provider must not receive a completed card' }).to eq(term.id => :skipped)
    expect(term.reload).to have_attributes(meaning: 'установа', content_version: 1)
  end

  it 'does not send a batch from inside a learning transaction' do
    batch = batch_for(source.terms.create!(phrase: 'Bank'))

    expect do
      source.with_learning_lock { batch.call { raise 'Provider must run outside the lock' } }
    end.to raise_error(ArgumentError, 'Translate outside a database transaction')
  end
end
