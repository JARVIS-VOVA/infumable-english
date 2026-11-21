# frozen_string_literal: true

RSpec.describe TextImportPreview, type: :model do
  self.use_transactional_tests = false

  it 'creates a single source when two requests confirm the same new-source preview', :aggregate_failures do
    owner = create(:user)
    preview = owner.text_import_previews.create!(
      source_attributes: { title: 'Text import' }, inputs: { 'king' => 3 }
    )

    results = concurrently([preview.id, preview.id], owner.id)
    source = owner.sources.sole
    expect(results).to eq([source.id, source.id])
    expect(source.terms.pluck(:phrase)).to eq(['King'])
    expect(source.phrase_frequencies.pluck(:occurrences)).to eq([3])
  ensure
    owner&.destroy!
  end

  it 'adds both confirmations when two previews contain the same counts for one source', :aggregate_failures do
    owner = create(:user)
    source = owner.sources.create!(title: 'Text import')
    card = source.terms.create!(phrase: 'King', meaning: 'monarch', learnt_at: 1.day.ago)
    saved_card = card.reload.attributes
    preview_ids = Array.new(2) do
      owner.text_import_previews.create!(source:, inputs: { 'king' => 2 }).id
    end

    expect(concurrently(preview_ids, owner.id)).to eq([source.id, source.id])
    expect(source.terms.sole.attributes).to eq(saved_card)
    expect(source.phrase_frequencies.pluck(:occurrences)).to eq([4])
    expect(source.text_inputs).to be_empty
  ensure
    owner&.destroy!
  end

  def concurrently(preview_ids, owner_id)
    ready = Queue.new
    start = Queue.new
    workers = preview_ids.map do |id|
      Thread.new do
        described_class.connection_pool.with_connection do
          user = User.find(owner_id)
          preview = user.text_import_previews.find(id)
          ready << true
          start.pop
          preview.confirm!(user, ['king']).id
        end
      end
    end
    workers.size.times { ready.pop }
    workers.size.times { start << true }
    workers.map(&:value)
  end
end
