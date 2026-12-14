# frozen_string_literal: true

RSpec.describe 'Scheduled recall', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'My dictionary') }
  let(:practice_path) { "/api/v1/sources/#{source.id}/practice" }

  before do
    host! 'api.example.test'
    https!
    post '/api/v1/sessions', params: { session: { email: owner.email, password: owner.password } }, as: :json
  end

  it 'presents and scores each meaning of the same prompt independently', :aggregate_failures do
    freeze_time do
      financial = source.terms.create!(phrase: 'bank', meaning: 'банк', priority: 2)
      riverside = source.terms.create!(phrase: 'bank', meaning: 'берег', priority: 1)

      first = present_card
      expect(first[:card]).to include(id: financial.id, phrase: 'Bank', meaning: 'банк',
                                     success_count: 0, learnt_at: nil)

      expect { answer(riverside, first.fetch(:snapshot), 'remember') }.not_to change { riverside.reload.attributes }
      expect(response).to have_http_status(:bad_request)
      expect { answer(financial, first.fetch(:snapshot), 'remember') }.not_to change { riverside.reload.attributes }
      expect(response).to have_http_status(:ok)
      expect(json_response[:card]).to include(id: financial.id, success_count: 1)

      second = present_card(answered_snapshot: first.fetch(:snapshot))
      expect(second[:card]).to include(id: riverside.id, phrase: 'Bank', meaning: 'берег',
                                      success_count: 0, learnt_at: nil)
      expect(second[:snapshot]).not_to eq(first[:snapshot])
      expect(second[:answered_snapshot_current]).to be(true)

      travel 1.minute
      expect { answer(riverside, second.fetch(:snapshot), 'forgot') }.not_to change { financial.reload.attributes }
      expect(response).to have_http_status(:ok)
      expect(json_response).to include(returned_to_learning: false)
      expect(json_response[:card]).to include(id: riverside.id, success_count: 0)
      expect(riverside.reload).to have_attributes(learnt_at: nil)
    end
  end

  it 'preserves dictionary cards and imported counts when resetting only the selected source', :aggregate_failures do
    sibling = owner.sources.create!(title: 'Other dictionary')
    translated = source.terms.create!(phrase: 'Bank', meaning: 'берег', success_count: 5,
                                      learnt_at: 3.days.ago, last_reviewed_at: 1.day.ago)
    sibling_card = sibling.terms.create!(phrase: 'Bank', meaning: 'банк', success_count: 4,
                                        learnt_at: 2.days.ago, last_reviewed_at: 1.day.ago)
    import_frequencies(source, { bank: 3, bridge: 2, valley: 1 }, selected_keys: %w[bank bridge])
    import_frequencies(sibling, { bank: 5 }, selected_keys: %w[bank])

    untranslated = source.terms.find_by!(phrase: 'Bridge')
    entries = dictionary_entries(source)
    expect(entries).to contain_exactly([translated.id, 'Bank', 'берег', 4], [untranslated.id, 'Bridge', nil, 2])
    sibling_entries = dictionary_entries(sibling)
    expect(sibling_entries).to eq([[sibling_card.id, 'Bank', 'банк', 6]])
    source_path = "/api/v1/sources/#{source.id}"
    get source_path
    expect(response).to have_http_status(:ok)
    request = { snapshot: json_response.fetch(:reset_progress_snapshot), action_id: SecureRandom.uuid }
    expect { post "#{source_path}/reset_progress", params: request, as: :json }.not_to change {
      [source.terms.pluck(:id, :priority),
       sibling_card.reload.attributes]
    }
    expect(response).to have_http_status(:ok)
    expect(translated.reload).to have_attributes(success_count: 0, learnt_at: nil)
    expect(dictionary_entries(source)).to match_array(entries)
    expect(dictionary_entries(sibling)).to eq(sibling_entries)
  end

  it 'rejects forged snapshots, malformed action IDs and unsupported answers', :aggregate_failures do
    term = source.terms.create!(phrase: 'tree')
    dictionary = RecallSnapshot.issue(source: source, term: term, channel: 'dictionary')
    answer(term, 'not signed', 'remember')
    expect(response).to have_http_status(:bad_request)
    answer(term, dictionary, 'remember', action_id: ['not-a-uuid'])
    expect(response).to have_http_status(:bad_request)
    answer(term, dictionary, 'forgot', action_id: SecureRandom.uuid)
    expect(response).to have_http_status(:bad_request)
  end

  it 'accepts a pending same-card answer after a content edit', :aggregate_failures do
    term = source.terms.create!(phrase: 'Bank', meaning: 'shore')
    outstanding = present_card[:snapshot]

    patch "/api/v1/terms/#{term.id}", params: { term: { meaning: 'institution' } }, as: :json
    expect(response).to have_http_status(:accepted)
    answer(term, outstanding, 'remember')
    expect(response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(meaning: 'institution', success_count: 1)
  end

  it 'rejects resuming practice with a signed presentation from another source', :aggregate_failures do
    term = source.terms.create!(phrase: 'Tree')
    other_source = owner.sources.create!(title: 'Other dictionary')
    other_card = other_source.terms.create!(phrase: 'Lake')
    snapshot = RecallSnapshot.issue(source: other_source, term: other_card, channel: 'web')

    expect do
      post practice_path, params: { previous_snapshot: snapshot }, as: :json
    end.not_to change { [term.reload.attributes, other_card.reload.attributes] }
    expect(response).to have_http_status(:bad_request)
    expect(json_response).to eq(errors: ['Invalid practice presentation.'])
  end

  %w[card source].each do |scope|
    it "counts a previous open card after a #{scope} reset", :aggregate_failures do
      term = source.terms.create!(phrase: 'Bank', success_count: 3, learnt_at: Time.current)
      outstanding = RecallSnapshot.issue(source: source, term: term, channel: 'web')
      reset_progress(term, scope)
      expect(response).to have_http_status(:ok)

      answer(term, outstanding, 'remember')
      expect(response).to have_http_status(:ok)
      expect(term.reload).to have_attributes(success_count: 1, learnt_at: nil)
    end
  end

  it 'keeps confirmed receipts private and unavailable after card deletion', :aggregate_failures do
    term = source.terms.create!(phrase: 'Private review')
    completed = present_card[:snapshot]
    answer(term, completed, 'remember')
    expect(response).to have_http_status(:ok)

    reader = create(:user)
    open_session do |session|
      session.host! 'api.example.test'
      session.https!
      session.post '/api/v1/sessions', params: { session: { email: reader.email, password: reader.password } },
                                       as: :json
      session.post "/api/v1/sources/#{source.id}/terms/#{term.id}/recall",
                   params: { snapshot: completed, answer: 'remember' }, as: :json
      expect(session.response).to have_http_status(:not_found)
    end

    delete "/api/v1/terms/#{term.id}"
    expect(response).to have_http_status(:ok)
    answer(term, completed, 'remember')
    expect(response).to have_http_status(:not_found)
  end

  it 'learns an untranslated card on its third consecutive dictionary action', :aggregate_failures do
    freeze_time do
      term = source.terms.create!(phrase: 'King')
      other_source = owner.sources.create!(title: 'Other dictionary')
      untranslated_match = other_source.terms.create!(phrase: 'KING')
      original_match = untranslated_match.reload.attributes
      dictionary_path = "/api/v1/sources/#{source.id}/terms"

      [1, 2, 3].each do |score|
        get dictionary_path, params: { learnt: false }
        expect(response).to have_http_status(:ok)
        card = json_response.fetch(:data).sole
        expect(card).to include(id: term.id, meaning: nil, success_count: score - 1, learnt_at: nil)

        snapshot = card.fetch(:learning_snapshot)
        action_id = SecureRandom.uuid
        answer(term, snapshot, 'remember', action_id: action_id)

        expect(response).to have_http_status(:ok)
        receipt = json_response
        learnt = score == 3
        expect(receipt).to include(newly_learnt: learnt)
        expect(receipt.fetch(:card)).to include(
          id: term.id, meaning: nil, success_count: score, learnt: learnt,
          learnt_at: learnt ? Time.current.as_json : nil,
        )
      end

      get dictionary_path, params: { learnt: true }
      expect(response).to have_http_status(:ok)
      expect(json_response.fetch(:data).sole).to include(id: term.id, meaning: nil, success_count: 3,
                                                        learnt_at: Time.current.as_json)
      expect(untranslated_match.reload.attributes).to eq(original_match)
    end
  end

  it 'propagates learnt state to exact translated pairs at the dictionary threshold', :aggregate_failures do
    freeze_time do
      term = source.terms.create!(phrase: 'Bank', meaning: 'берег')
      other_source = owner.sources.create!(title: 'Other dictionary')
      last_reviewed_at = 1.minute.ago
      match = other_source.terms.create!(phrase: 'BANK', meaning: 'берег', success_count: 1,
                                         last_reviewed_at: last_reviewed_at)
      learnt_source = owner.sources.create!(title: 'Learnt dictionary')
      already_learnt = learnt_source.terms.create!(
        phrase: 'bank', meaning: 'берег',
        learnt_at: 4.days.ago,
        last_reviewed_at: 1.day.ago, success_count: 6
      )
      other_form = other_source.terms.create!(phrase: 'Banks', meaning: 'берег')
      other_meaning = other_source.terms.create!(phrase: 'bank', meaning: 'банк')
      untranslated = other_source.terms.create!(phrase: 'bank')
      foreign_source = create(:user).sources.create!(title: 'Foreign dictionary')
      foreign = foreign_source.terms.create!(phrase: 'BANK', meaning: 'берег')
      independent_cards = [already_learnt, other_form, other_meaning, untranslated, foreign]
      independent_states = independent_cards.map { |card| card.reload.attributes }

      get "/api/v1/sources/#{source.id}/terms", params: { learnt: false }
      expect(response).to have_http_status(:ok)
      snapshot = json_response.fetch(:data).sole.fetch(:learning_snapshot)

      [1, 2].each do |score|
        action_id = SecureRandom.uuid
        expect { answer(term, snapshot, 'remember', action_id: action_id) }.not_to change { match.reload.attributes }
        expect(response).to have_http_status(:ok)
        receipt = json_response
        expect(receipt).to include(
          newly_learnt: false, card: a_hash_including(success_count: score)
        )
        expect(term.reload.success_count).to eq(score)
        travel 1.minute
      end

      action_id = SecureRandom.uuid
      answer(term, snapshot, 'remember', action_id: action_id)
      expect(response).to have_http_status(:ok)
      receipt = json_response
      expect(receipt).to include(newly_learnt: true, card: a_hash_including(success_count: 3))
      expect(match.reload).to have_attributes(
        learnt: true, learnt_at: Time.current,
        success_count: 1, last_reviewed_at: last_reviewed_at
      )
      match_state = match.attributes

      travel 1.minute
      expect(term.reload.success_count).to eq(3)
      expect(match.reload.attributes).to eq(match_state)
      expect(independent_cards.map { |card| card.reload.attributes }).to eq(independent_states)
    end
  end

  def present_card(**context)
    post practice_path, params: context, as: :json
    expect(response).to have_http_status(:ok)
    json_response
  end

  def answer(term, snapshot, result, **arguments)
    post "/api/v1/sources/#{source.id}/terms/#{term.id}/recall",
         params: { snapshot: snapshot, answer: result, **arguments }, as: :json
  end

  def import_frequencies(dictionary, counts, selected_keys:)
    frequencies = counts.slice(*selected_keys.map(&:to_sym)).map { |key, occurrences| { key:, occurrences: } }
    post '/api/v1/text_imports', params: { source_id: dictionary.id, frequencies: }, as: :json
    expect(response).to have_http_status(:ok)
  end

  def dictionary_entries(dictionary)
    get "/api/v1/sources/#{dictionary.id}/terms"
    expect(response).to have_http_status(:ok)
    json_response.fetch(:data).pluck(:id, :phrase, :meaning, :observed_frequency)
  end

  def reset_progress(term, scope)
    action_id = SecureRandom.uuid
    if scope == 'source'
      snapshot = RecallSnapshot.issue(source: source, channel: 'source_reset')
      post "/api/v1/sources/#{source.id}/reset_progress", params: { snapshot: snapshot, action_id: action_id }, as: :json
    else
      answer(term, learnt_dictionary_snapshot, 'learn_again', action_id: action_id)
    end
  end

  def learnt_dictionary_snapshot
    get "/api/v1/sources/#{source.id}/terms", params: { learnt: true }
    json_response.fetch(:data).first.fetch(:learning_snapshot)
  end
end
