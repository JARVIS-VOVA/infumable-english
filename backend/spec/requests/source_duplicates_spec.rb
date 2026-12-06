# frozen_string_literal: true

RSpec.describe 'Source duplicates', type: :request do
  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'My dictionary') }
  let(:duplicates_path) { "/api/v1/sources/#{source.id}/duplicates" }

  before do
    host! 'api.example.test'
    https!
    sign_in(owner)
  end

  it 'paginates normalized form groups across both learning states and includes legacy cards', :aggregate_failures do
    10.times do |index|
      phrase = "a phrase #{index}"
      create_term(phrase: phrase)
      create_term(phrase: phrase, meaning: 'a definition')
    end
    learnt = create_term(phrase: 'DOn’T', meaning: 'stop', learnt_at: 1.day.ago)
    legacy = create_term(phrase: "don't", meaning: 'refrain')
    learnt.update!(priority: 7)
    create_term(phrase: 'unique word')
    create_term(meaning: 'meaning by itself')
    owner.sources.create!(title: 'Other dictionary').terms.create!(phrase: 'unique word')

    get duplicates_path, params: { page: 1, learnt: false, limit: 1 }

    expect(response).to have_http_status(:ok)
    expect(response.headers['Cache-Control']).to include('no-store')
    expect(json_response[:meta]).to include(total_count: 11, total_pages: 2, current_page: 1, per_page: 10)
    expect(json_response[:data].size).to eq(10)

    get duplicates_path, params: { page: 99, learnt: false }

    expect(json_response[:meta]).to include(total_count: 11, current_page: 2)
    expect(json_response[:data]).to match([a_hash_including(
      phrase_key: "don't", observed_frequency: 7,
      terms: [a_hash_including(id: learnt.id, learnt: true), a_hash_including(id: legacy.id, learnt: false)]
    )])
  end

  it 'groups legacy-only cards with canonically equivalent phrase keys' do
    cards = [create_term(phrase: 'Café'), create_term(phrase: "CAFE\u0301", meaning: 'coffee shop')]

    get duplicates_path

    expect(json_response[:data]).to match([a_hash_including(
      phrase_key: 'café', terms: cards.map { |card| a_hash_including(id: card.id) }
    )])
  end

  it 'lets the owner keep a legacy card while excluding a card from an unowned source', :aggregate_failures do
    kept = create_term(phrase: 'Bank', meaning: 'institution', learnt_at: 1.day.ago)
    removed = create_term(phrase: 'bank', meaning: 'shore')
    foreign_source = create(:user).sources.create!(title: 'Another account')
    foreign = foreign_source.terms.create!(phrase: 'BANK', meaning: 'branch')

    get duplicates_path

    expect(json_response[:data]).to match([a_hash_including(
      phrase_key: 'bank', terms: [a_hash_including(id: kept.id), a_hash_including(id: removed.id)]
    )])

    merge(kept, foreign)
    expect(response).to have_http_status(:conflict)
    delete "#{duplicates_path}/#{foreign.id}", as: :json
    expect(response).to have_http_status(:not_found)

    merge(kept, removed)
    expect(response).to have_http_status(:ok)
    expect(kept.reload).to have_attributes(source_id: source.id, phrase: 'Bank', learnt: true)
    expect(source.terms.pluck(:id)).to eq([kept.id])
    expect(foreign.reload.meaning).to eq('branch')
  end

  it 'hides duplicates from readers of public dictionaries and prevents their mutations', :aggregate_failures do
    kept = create_term(phrase: 'Bank', meaning: 'institution')
    removed = create_term(phrase: 'bank', meaning: 'shore')
    sign_in(create(:user))

    get duplicates_path
    expect(response).to have_http_status(:not_found)

    merge(kept, removed)
    expect(response).to have_http_status(:not_found)

    delete "#{duplicates_path}/#{removed.id}", as: :json
    expect(response).to have_http_status(:not_found)
    expect(source.terms.pluck(:id)).to contain_exactly(kept.id, removed.id)
  end

  it 'keeps the selected card and its form frequency while resetting progress for an adopted translation', :aggregate_failures do
    reviewed_at = 1.day.ago
    progress = {
      success_count: 5, learnt_at: reviewed_at,
      last_reviewed_at: reviewed_at
    }
    kept = create_term(phrase: 'Bank', meaning: 'institution', priority: 4, **progress)
    removed = create_term(phrase: 'bank', meaning: 'shore')
    unrelated = create_term(phrase: 'Bank', meaning: 'rely on', priority: 7, **progress)
    other_source = owner.sources.create!(title: 'Other dictionary')
    other_card = other_source.terms.create!(phrase: 'Bank', meaning: 'shore', **progress)
    unrelated_attributes = unrelated.reload.attributes
    other_card_attributes = other_card.reload.attributes

    get duplicates_path

    merge(kept, removed, translation_id: removed.id)

    expect(response).to have_http_status(:ok)
    expect(json_response).to include(id: kept.id, meaning: 'shore', observed_frequency: 4)
    expect(kept.reload).to have_attributes(
      phrase: 'Bank', priority: 4, success_count: 0, learnt: false, learnt_at: nil,
      last_reviewed_at: nil
    )
    expect(source.terms.pluck(:id)).to contain_exactly(kept.id, unrelated.id)
    expect(unrelated.reload.attributes).to eq(unrelated_attributes)
    expect(unrelated.observed_frequency).to eq(7)
    expect(other_card.reload.attributes).to eq(other_card_attributes)

    merge(kept, removed)
    expect(response).to have_http_status(:conflict)
  end

  it 'keeps every attribute when the selected translation is canonically the same' do
    kept = create_term(phrase: 'Bank', meaning: "cafe\u0301", learnt_at: 1.day.ago)
    removed = create_term(phrase: 'BANK', meaning: 'café')
    original = kept.reload.attributes

    merge(kept, removed, translation_id: removed.id)

    expect(response).to have_http_status(:ok)
    expect(kept.reload.attributes).to eq(original)
    expect(source.terms.pluck(:id)).to eq([kept.id])
  end

  it 'rolls back deletion when adopting a translation would collide with another existing card', :aggregate_failures do
    kept = create_term(phrase: 'Bank', meaning: 'financial institution')
    removed = create_term(phrase: 'bank', meaning: 'shore')
    older_duplicate = create_term(phrase: 'BANK', meaning: 'shore')

    merge(kept, removed, translation_id: removed.id)

    expect(response).to have_http_status(:unprocessable_content)
    expect(kept.reload).to have_attributes(meaning: 'financial institution')
    expect(source.terms.pluck(:id)).to contain_exactly(kept.id, removed.id, older_duplicate.id)
  end

  it 'adopts a selected translation even when another account has the same card', :aggregate_failures do
    kept = create_term(phrase: 'Bank', meaning: 'institution', learnt_at: 1.day.ago)
    removed = create_term(phrase: 'bank', meaning: 'shore')
    foreign_source = create(:user).sources.create!(title: 'Another account')
    foreign = foreign_source.terms.create!(phrase: 'BANK', meaning: 'shore', learnt_at: 1.day.ago)
    original_foreign_attributes = foreign.attributes

    merge(kept, removed, translation_id: removed.id)

    expect(response).to have_http_status(:ok)
    expect(kept.reload).to have_attributes(meaning: 'shore', learnt: false)
    expect(source.terms.pluck(:id)).to eq([kept.id])
    expect(foreign.reload.attributes).to eq(original_foreign_attributes)
  end

  it 'rejects different forms, selections from another source and invalid choices', :aggregate_failures do
    kept = create_term(phrase: 'Bank', meaning: 'institution')
    removed = create_term(phrase: 'bank', meaning: 'shore')
    different_form = create_term(phrase: 'branch')
    other_source = owner.sources.create!(title: 'Other dictionary')
    other_card = other_source.terms.create!(phrase: 'Bank')

    merge(kept, different_form)
    expect(response).to have_http_status(:conflict)
    merge(kept, other_card)
    expect(response).to have_http_status(:conflict)
    merge(kept, removed, translation_id: different_form.id)
    expect(response).to have_http_status(:bad_request)
    merge(kept, kept)
    expect(response).to have_http_status(:bad_request)
    expect(source.terms.pluck(:id)).to contain_exactly(kept.id, removed.id, different_form.id)
  end

  it 'deletes only the selected current card and leaves the form frequency in place', :aggregate_failures do
    kept = create_term(phrase: 'Bank', meaning: 'institution')
    removed = create_term(phrase: 'bank', meaning: 'shore')
    kept.update!(priority: 7)
    removed.update!(meaning: 'riverbank')
    path = "#{duplicates_path}/#{removed.id}"

    delete path, as: :json
    expect(response).to have_http_status(:ok)
    expect(source.terms.pluck(:id)).to eq([kept.id])
    expect(kept.observed_frequency).to eq(7)

    get duplicates_path, params: { page: 2 }
    expect(json_response[:data]).to be_empty
    expect(json_response[:meta]).to include(current_page: 1, total_count: 0)
  end

  it 'deletes the current card after its definition changes' do
    term = create_term(phrase: 'Bank', meaning: 'institution')
    term.update!(meaning: 'credit union')

    delete "/api/v1/terms/#{term.id}", as: :json

    expect(response).to have_http_status(:ok)
    expect(source.terms.exists?(term.id)).to be(false)
  end

  it 'rejects a second outdated duplicate delete when only the legacy card remains', :aggregate_failures do
    first = create_term(phrase: 'CAFÉ', meaning: 'coffee shop')
    last = create_term(phrase: "Cafe\u0301", meaning: 'café')
    foreign_source = create(:user).sources.create!(title: 'Another account')
    foreign = foreign_source.terms.create!(phrase: 'Café', meaning: 'coffee')
    owner.sources.create!(title: 'Other dictionary').terms.create!(phrase: 'Café')

    delete "#{duplicates_path}/#{first.id}", as: :json
    expect(response).to have_http_status(:ok)

    delete "#{duplicates_path}/#{last.id}", as: :json
    expect(response).to have_http_status(:conflict)
    expect(source.terms.pluck(:id)).to eq([last.id])
    expect(foreign.reload.meaning).to eq('coffee')

    delete "/api/v1/terms/#{last.id}", as: :json
    expect(response).to have_http_status(:ok)
  end

  def create_term(**attributes)
    source.terms.create!(**attributes)
  end

  def merge(kept, removed, **overrides)
    post "#{duplicates_path}/merge", params: {
      keep_id: kept.id, remove_id: removed.id,
      translation_id: kept.id, **overrides
    }, as: :json
  end

  def sign_in(user)
    post '/api/v1/sessions', params: { session: { email: user.email, password: user.password } }, as: :json
  end
end
