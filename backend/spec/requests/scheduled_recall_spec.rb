# frozen_string_literal: true

RSpec.describe 'Scheduled recall', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:owner) { create(:user) }
  let(:source) { owner.sources.create!(title: 'My dictionary') }
  let(:practice_path) { "/api/v1/sources/#{source.id}/practice" }
  let(:learnt_match) do
    other_source = owner.sources.create!(title: 'Matching dictionary')
    other_source.terms.create!(
      phrase: 'BANK', meaning: 'берег', learning_score: 4, learning_threshold: 4, rules_version: 1,
      success_count: 7, learnt_at: 4.days.ago, spacing_step: 2, next_review_at: 6.days.from_now,
      last_reviewed_at: 1.day.ago, last_notified_at: 2.days.ago
    )
  end

  before do
    host! 'api.example.test'
    https!
    post '/api/v1/sessions', params: { session: { email: owner.email, password: owner.password } }, as: :json
  end

  it 'introduces cards without scoring and preserves the short due date on an early success', :aggregate_failures do
    freeze_time do
      term = source.terms.create!(phrase: 'bank')
      presentation = present_card
      expect(presentation[:card]).to include(learning_score: 0, next_review_at: 5.minutes.from_now.as_json)
      expect(presentation[:progress]).to include(learning_count: 1, new_count: 0)

      travel 1.minute
      answer(term, presentation[:snapshot], 'remember')
      expect(response).to have_http_status(:ok)
      receipt = json_response
      expect(receipt[:card]).to include(learning_score: 1, success_count: 1,
                                       next_review_at: presentation.dig(:card, :next_review_at))

      answer(term, presentation[:snapshot], 'remember')
      expect(json_response).to eq(receipt)
      expect(term.reload).to have_attributes(learning_score: 1, success_count: 1)
      expect(source.learning_actions.first).to have_attributes(learning_threshold: 3, rules_version: 1)
      post practice_path, params: { answered_snapshot: presentation[:snapshot] }, as: :json
      expect(json_response[:answered_snapshot_current]).to be(true)

      answer(term, presentation[:snapshot], 'forgot')
      expect(response).to have_http_status(:conflict)
      expect(term.reload.success_count).to eq(1)
    end
  end

  it 'scores a distinct early showing in a one-card source without moving the short due date', :aggregate_failures do
    freeze_time do
      term = source.terms.create!(phrase: 'bank')
      first_snapshot = present_card.fetch(:snapshot)
      due_at = 5.minutes.from_now

      answer(term, first_snapshot, 'remember')
      expect(response).to have_http_status(:ok)
      first_receipt = json_response
      expect(first_receipt.fetch(:card)).to include(learning_score: 1, success_count: 1, next_review_at: due_at.as_json)

      travel 1.minute
      early = present_card(answered_snapshot: first_snapshot)
      expect(early.fetch(:card)).to include(id: term.id, learning_score: 1, next_review_at: due_at.as_json)
      expect(early.fetch(:snapshot)).not_to eq(first_snapshot)

      answer(term, early.fetch(:snapshot), 'remember')
      expect(response).to have_http_status(:ok)
      expect(json_response.fetch(:card)).to include(learning_score: 2, success_count: 2, learnt_at: nil,
                                                   next_review_at: due_at.as_json)
      expect(term.reload).to have_attributes(learning_score: 2, success_count: 2, next_review_at: due_at)

      expect_receipt_replay(term, first_snapshot, 'remember', first_receipt)
    end
  end

  it 'only learns a card one point below the threshold after an explicit answer', :aggregate_failures do
    freeze_time do
      term = source.terms.create!(
        phrase: 'bank', meaning: 'банк', learning_score: 2, learning_threshold: 3, rules_version: 1,
        success_count: 2, last_reviewed_at: 5.minutes.ago, next_review_at: Time.current
      )
      unlearnt = { id: term.id, meaning: 'банк', learning_score: 2, success_count: 2, learnt: false, learnt_at: nil }

      first = present_card
      expect(first.fetch(:card)).to include(unlearnt)

      reopened = present_card(previous_snapshot: first.fetch(:snapshot))
      expect(reopened.fetch(:card)).to include(unlearnt)
      expect(reopened.fetch(:progress)).to include(learnt_count: 0, unlearnt_count: 1)
      expect(reopened.fetch(:snapshot)).not_to eq(first.fetch(:snapshot))
      expect(term.reload).to have_attributes(learning_score: 2, success_count: 2, learnt_at: nil)
      expect(source.learning_actions).to be_empty

      answer(term, reopened.fetch(:snapshot), 'remember')
      expect(response).to have_http_status(:ok)
      expect(json_response).to include(
        newly_learnt: true, card: a_hash_including(id: term.id, learning_score: 3, success_count: 3, learnt: true)
      )
      expect(term.reload).to have_attributes(learning_score: 3, success_count: 3, learnt_at: Time.current)
      expect(source.learning_actions.sole.term_id).to eq(term.id)
    end
  end

  it 'reschedules on-time and late successes below the configured threshold', :aggregate_failures do
    allow(ENV).to receive(:fetch).and_call_original
    allow(ENV).to receive(:fetch).with('RECALL_SCORE_THRESHOLD').and_return('4')

    freeze_time do
      term = source.terms.create!(phrase: 'bank', meaning: 'банк')
      other_source = owner.sources.create!(title: 'Other dictionary')
      match = other_source.terms.create!(
        phrase: 'BANK', meaning: 'банк', learning_score: 2, learning_threshold: 5, rules_version: 1, success_count: 2
      )
      expect(present_card[:card]).to include(learning_threshold: 4)

      [5.minutes, 6.minutes, 5.minutes].each_with_index do |elapsed, score|
        travel elapsed
        presentation = present_card
        expect(presentation[:card]).to include(learning_score: score, success_count: score)

        answer(term, presentation.fetch(:snapshot), 'remember')
        expect(response).to have_http_status(:ok)
        expect(json_response[:card]).to include(learning_score: score + 1, success_count: score + 1, learnt_at: nil,
                                                next_review_at: 5.minutes.from_now.as_json)
      end

      travel 5.minutes
      answer(term, present_card.fetch(:snapshot), 'remember')
      expect(response).to have_http_status(:ok)
      expect(json_response[:card]).to include(learning_score: 4, learnt_at: Time.current.as_json)
      expect(match.reload).to have_attributes(
        learning_score: 5, learning_threshold: 5, learnt_at: Time.current, next_review_at: 1.day.from_now
      )
    end
  end

  it 'presents and scores each meaning of the same prompt independently', :aggregate_failures do
    freeze_time do
      financial = source.terms.create!(phrase: 'bank', meaning: 'банк')
      riverside = source.terms.create!(phrase: 'bank', meaning: 'берег')

      first = present_card
      expect(first[:card]).to include(id: financial.id, phrase: 'bank', meaning: 'банк',
                                     learning_score: 0, success_count: 0, learnt_at: nil)
      expect(source.learning_actions).to be_empty

      expect { answer(riverside, first.fetch(:snapshot), 'remember') }.not_to change { riverside.reload.attributes }
      expect(response).to have_http_status(:bad_request)
      expect { answer(financial, first.fetch(:snapshot), 'remember') }.not_to change { riverside.reload.attributes }
      expect(response).to have_http_status(:ok)
      expect(json_response[:card]).to include(id: financial.id, learning_score: 1, success_count: 1)

      second = present_card(answered_snapshot: first.fetch(:snapshot))
      expect(second[:card]).to include(id: riverside.id, phrase: 'bank', meaning: 'берег',
                                      learning_score: 0, success_count: 0, learnt_at: nil)
      expect(second[:snapshot]).not_to eq(first[:snapshot])
      expect(second[:answered_snapshot_current]).to be(true)
      expect(source.learning_actions.pluck(:term_id)).to eq([financial.id])

      travel 1.minute
      expect { answer(riverside, second.fetch(:snapshot), 'forgot') }.not_to change { financial.reload.attributes }
      expect(response).to have_http_status(:ok)
      expect(json_response).to include(returned_to_learning: false)
      expect(json_response[:card]).to include(id: riverside.id, learning_score: 0, success_count: 0)
      expect(riverside.reload).to have_attributes(learnt_at: nil, next_review_at: 5.minutes.from_now)
      expect(source.learning_actions.order(:id).pluck(:term_id)).to eq([financial.id, riverside.id])
    end
  end

  it 'introduces cards by observed frequency and continues a small source by oldest answer', :aggregate_failures do
    freeze_time do
      legacy = source.terms.create!(phrase: 'Aardvark', priority: 99)
      birch = source.terms.create!(phrase: 'Birch', priority: 50)
      amber = source.terms.create!(phrase: 'Amber')
      zebra = source.terms.create!(phrase: 'Zebra')
      source.terms.create!(phrase: 'Lynx', learnt_at: 1.hour.ago, learning_score: 3, last_reviewed_at: 1.hour.ago,
                           next_review_at: 23.hours.from_now)
      import_frequencies(source, { birch: 2, amber: 2, zebra: 3 }, selected_keys: [])
      owner.sources.create!(title: 'Other source').terms.create!(phrase: 'Elsewhere', next_review_at: 2.days.ago)

      first_due_at = 5.minutes.from_now
      answered_snapshot = nil
      [[zebra, 3], [amber, 2], [birch, 2], [legacy, nil]].each do |term, frequency|
        due_at = 5.minutes.from_now.as_json
        presentation = present_card(answered_snapshot: answered_snapshot)
        expect(presentation.fetch(:card)).to include(id: term.id, observed_frequency: frequency,
                                                    learning_score: 0, success_count: 0, learnt_at: nil,
                                                    next_review_at: due_at)

        answered_snapshot = presentation.fetch(:snapshot)
        answer(term, answered_snapshot, 'remember')
        expect(response).to have_http_status(:ok)
        travel 30.seconds
      end

      expect(Time.current).to be < first_due_at
      early = present_card(answered_snapshot: answered_snapshot)
      expect(early.fetch(:progress)).to include(learning_count: 4, new_count: 0, learnt_count: 1)
      expect(early.fetch(:card)).to include(id: zebra.id, observed_frequency: 3, learning_score: 1, success_count: 1,
                                           next_review_at: first_due_at.as_json)
      answer(zebra, early.fetch(:snapshot), 'remember')
      expect(response).to have_http_status(:ok)
      expect(json_response.fetch(:card)).to include(learning_score: 2, next_review_at: first_due_at.as_json)
      expect(present_card(answered_snapshot: early.fetch(:snapshot)).dig(:card, :id)).to eq(amber.id)
    end
  end

  it 'continues an all-learnt source with the oldest answer before any review is due', :aggregate_failures do
    freeze_time do
      source.terms.create!(phrase: 'Amber', learnt_at: 4.days.ago, learning_score: 3, success_count: 4,
                           last_reviewed_at: 1.day.ago, next_review_at: 2.days.from_now, spacing_step: 1)
      oldest = source.terms.create!(phrase: 'Zebra', learnt_at: 5.days.ago, learning_score: 3, success_count: 5,
                                    last_reviewed_at: 2.days.ago, next_review_at: 5.days.from_now, spacing_step: 2)

      expect { present_card }.not_to change { oldest.reload.attributes }
      expect(json_response.fetch(:card)).to include(id: oldest.id, learnt: true, learning_score: 3, success_count: 5,
                                                    next_review_at: oldest.next_review_at.as_json)
    end
  end

  it 'orders due reviews ahead of a thousand unseen cards by deadline and last review', :aggregate_failures do
    freeze_time do
      unseen_cards = Array.new(1_000) do |index|
        phrase = "New card #{index}"
        { phrase: phrase, normalized_phrase: Term.phrase_key(phrase) }
      end
      source.terms.insert_all!(unseen_cards)

      first_due_at = 1.day.from_now
      later_due_at = first_due_at + 1.minute
      learning = source.terms.create!(phrase: 'Bridge', learning_score: 1, next_review_at: first_due_at,
                                      last_reviewed_at: first_due_at - 4.minutes)
      later_learnt = source.terms.create!(phrase: 'River', learnt_at: 4.days.ago, learning_score: 3, spacing_step: 1,
                                          next_review_at: later_due_at, last_reviewed_at: later_due_at - 3.days)
      first_learnt = source.terms.create!(phrase: 'Valley', learnt_at: Time.current, learning_score: 3, spacing_step: 0,
                                          next_review_at: first_due_at, last_reviewed_at: Time.current)

      travel_to first_due_at
      first = present_card
      expect(first.fetch(:card)).to include(id: first_learnt.id, learnt: true, next_review_at: first_due_at.as_json)
      expect(first.fetch(:progress)).to include(new_count: 1_000)
      answer(first_learnt, first.fetch(:snapshot), 'remember')
      expect(response).to have_http_status(:ok)

      travel_to later_due_at
      second = present_card(answered_snapshot: first.fetch(:snapshot))
      expect(second.fetch(:card)).to include(id: learning.id, learnt: false, next_review_at: first_due_at.as_json)
      answer(learning, second.fetch(:snapshot), 'remember')
      expect(response).to have_http_status(:ok)

      third = present_card(answered_snapshot: second.fetch(:snapshot))
      expect(third.fetch(:card)).to include(id: later_learnt.id, learnt: true, next_review_at: later_due_at.as_json)
    end
  end

  it 'returns only the answered card to short practice after an early Forgot answer', :aggregate_failures do
    freeze_time do
      due_at = 1.day.from_now
      term = source.terms.create!(phrase: 'Bank', meaning: 'берег', learnt_at: Time.current, learning_score: 3,
                                  success_count: 3, spacing_step: 0, next_review_at: due_at)
      presentation = present_card
      expect(presentation[:card]).to include(id: term.id, learning_score: 3, next_review_at: due_at.as_json)
      expect(presentation.fetch(:progress)).to include(terms_count: 1, learnt_count: 1, learning_count: 0)
      later_presentation = present_card

      travel 1.hour
      expect do
        answer(term, presentation.fetch(:snapshot), 'forgot')
      end.not_to change { learnt_match.reload.attributes }

      expect(response).to have_http_status(:ok)
      receipt = json_response
      expect(receipt).to include(returned_to_learning: true)
      expect(receipt.fetch(:card)).to include(learning_score: 2, learnt_at: nil, next_review_kind: 'short',
                                             next_review_at: 5.minutes.from_now.as_json)
      expect(term.reload).to have_attributes(learning_score: 2, learnt_at: nil, last_reviewed_at: Time.current,
                                             next_review_at: 5.minutes.from_now)
      expect(present_card.fetch(:progress)).to include(terms_count: 1, learnt_count: 0, learning_count: 1)
      get "/api/v1/sources/#{source.id}/terms", params: { learnt: true }
      expect(json_response.fetch(:data)).to be_empty

      answer(term, later_presentation.fetch(:snapshot), 'forgot')
      expect(response).to have_http_status(:ok)
      expect(json_response).to include(returned_to_learning: false, card: a_hash_including(learning_score: 1))
      expect_receipt_replay(term, presentation.fetch(:snapshot), 'forgot', receipt)
    end
  end

  it 'preserves short and long review state after missed days without an answer', :aggregate_failures do
    travel_to Time.utc(2026, 11, 21, 12) do
      learnt = source.terms.create!(phrase: 'Bank', learning_score: 3, success_count: 4, learnt_at: 3.days.ago,
                                    last_reviewed_at: Time.current, last_notified_at: Time.current,
                                    spacing_step: 1, next_review_at: 3.days.from_now)
      learnt_presentation = present_card
      started = source.terms.create!(phrase: 'Work', learning_score: 2, success_count: 2,
                                     last_reviewed_at: Time.current, next_review_at: 5.minutes.from_now)
      saved_states = [started, learnt].map { |card| card.reload.attributes }
      initial_progress = present_card.fetch(:progress)
      expect(initial_progress).to include(terms_count: 2, learnt_count: 1, review_today_count: 1)

      travel 4.days
      overdue = present_card
      expect(overdue.fetch(:progress)).to include(terms_count: 2, learnt_count: 1, review_today_count: 2)
      expect(overdue.fetch(:card)).to include(
        id: started.id, learning_score: 2, success_count: 2, learnt_at: nil,
        next_review_at: started.next_review_at.as_json, next_review_kind: 'short'
      )
      expect(present_card(previous_snapshot: learnt_presentation.fetch(:snapshot)).fetch(:card)).to include(
        id: learnt.id, learning_score: 3, success_count: 4, learnt_at: learnt.learnt_at.as_json,
        next_review_at: learnt.next_review_at.as_json, next_review_kind: 'long'
      )
      expect([started, learnt].map { |card| card.reload.attributes }).to eq(saved_states)

      get "/api/v1/sources/#{source.id}/terms", params: { learnt: true }
      expect(json_response.fetch(:data).sole).to include(id: learnt.id, learnt: true, learning_score: 3,
                                                        learning_threshold: 3, next_review_at: learnt.next_review_at.as_json)
    end
  end

  it 'keeps answering after filling the working set and replaces a newly learnt card', :aggregate_failures do
    freeze_time do
      cards = Array.new(22) { |index| source.terms.create!(phrase: format('Card %02d', index)) }
      first = cards.first
      answered_snapshot = nil

      cards.first(20).each do |card|
        presentation = present_card(answered_snapshot: answered_snapshot)
        expect(presentation.dig(:card, :id)).to eq(card.id)
        answered_snapshot = presentation.fetch(:snapshot)
        answer(card, answered_snapshot, 'remember')
        expect(response).to have_http_status(:ok)
        travel 1.second
      end

      full = present_card(answered_snapshot: answered_snapshot)
      expect(full.dig(:card, :id)).to eq(first.id)
      expect(full.fetch(:progress)).to include(learning_count: 20, new_count: 2)
      answer(first, full.fetch(:snapshot), 'remember')
      expect(response).to have_http_status(:ok)
      expect(json_response).to include(newly_learnt: false)
      expect(source.learning_actions.count).to eq(21)

      reopened = present_card
      expect(reopened.dig(:card, :id)).to eq(cards.second.id)
      expect(reopened.fetch(:progress)).to include(learning_count: 20, new_count: 2)

      travel_to first.reload.next_review_at
      due_review = present_card
      expect(due_review.dig(:card, :id)).to eq(first.id)
      answer(first, due_review.fetch(:snapshot), 'remember')
      expect(response).to have_http_status(:ok)
      expect(json_response).to include(newly_learnt: true)

      new_card = cards.fetch(20)
      replacement = present_card(answered_snapshot: due_review.fetch(:snapshot))
      expect(replacement.dig(:card, :id)).to eq(new_card.id)
      expect(replacement.fetch(:progress)).to include(learning_count: 20, new_count: 1, learnt_count: 1)

      replacement_snapshot = replacement.fetch(:snapshot)
      answer(new_card, replacement_snapshot, 'remember')
      expect(response).to have_http_status(:ok)

      continued = present_card(answered_snapshot: replacement_snapshot)
      expect(cards[1..20].map(&:id)).to include(continued.dig(:card, :id))
      expect(continued.fetch(:progress)).to include(learning_count: 20, new_count: 1)
      expect(cards.last.reload.next_review_at).to be_nil
    end
  end

  it 'orders early practice by first exposure or the latest answer', :aggregate_failures do
    freeze_time do
      earlier = source.terms.create!(phrase: 'Answered earlier')
      first = present_card
      answer(earlier, first[:snapshot], 'remember')

      travel 1.minute
      new_card = source.terms.create!(phrase: 'First shown recently')
      shown = present_card
      expect(shown.dig(:card, :id)).to eq(new_card.id)
      introduced_at = Time.current
      expect(new_card.reload).to have_attributes(last_reviewed_at: introduced_at,
                                                 next_review_at: 5.minutes.from_now,
                                                 learning_score: 0, success_count: 0)

      travel 1.minute
      post practice_path, params: { previous_snapshot: shown[:snapshot] }, as: :json
      expect(json_response.dig(:card, :id)).to eq(new_card.id)
      expect(new_card.reload.last_reviewed_at).to eq(introduced_at)
      expect(present_card.dig(:card, :id)).to eq(earlier.id)
    end
  end

  it 'resumes an unfinished card with its current content and issues a fresh presentation', :aggregate_failures do
    term = source.terms.create!(phrase: 'Bank')
    source.terms.create!(phrase: 'Zoo')
    first = present_card
    expect(first.dig(:card, :id)).to eq(term.id)
    term.update!(meaning: 'берег')

    post practice_path, params: { previous_snapshot: first[:snapshot] }, as: :json
    expect(response).to have_http_status(:ok)
    resumed = json_response
    expect(resumed[:card]).to include(id: term.id, meaning: 'берег', content_version: 1, learning_score: 0)
    expect(resumed[:snapshot]).not_to eq(first[:snapshot])
    answer(term, first[:snapshot], 'remember')
    expect(response).to have_http_status(:conflict)
    answer(term, resumed[:snapshot], 'remember')
    expect(response).to have_http_status(:ok)

    post practice_path, params: { previous_snapshot: resumed[:snapshot] }, as: :json
    expect(json_response.dig(:card, :phrase)).to eq('Zoo')
    post practice_path, params: { previous_snapshot: 'not signed' }, as: :json
    expect(response).to have_http_status(:bad_request)
  end

  it 'binds responses to the owner, source, card and both reset cycles', :aggregate_failures do
    Source.where(id: source.id).update_all("target_language = 'pt-BR'")
    term = source.terms.create!(phrase: 'tree', learnt_at: Time.current, learning_score: 3)
    other_term = source.terms.create!(phrase: 'branch', next_review_at: 1.day.from_now, learning_score: 1)
    other_source = owner.sources.create!(title: 'Other dictionary')
    other_owner_source = create(:user).sources.create!(title: 'Public', is_public: true)
    dictionary = RecallSnapshot.issue(source: source, term: term, channel: 'dictionary')
    web = RecallSnapshot.issue(source: source, term: term, channel: 'web')

    answer(other_term, web, 'remember')
    expect(response).to have_http_status(:bad_request)
    post "/api/v1/sources/#{other_source.id}/terms/#{term.id}/recall",
         params: { snapshot: web, answer: 'remember' }, as: :json
    expect(response).to have_http_status(:bad_request)
    post "/api/v1/sources/#{other_owner_source.id}/practice", params: {}, as: :json
    expect(response).to have_http_status(:not_found)

    action_id = SecureRandom.uuid
    answer(term, dictionary, 'learn_again', action_id: action_id)
    expect(response).to have_http_status(:ok)
    answer(term, dictionary, 'learn_again', action_id: action_id)
    expect(response).to have_http_status(:ok)
    answer(term, web, 'remember')
    expect(response).to have_http_status(:conflict)
    expect(term.reload.learning_epoch).to eq(1)
    expect(other_term.reload.learning_score).to eq(1)

    snapshot = RecallSnapshot.issue(source: source, channel: 'source_reset')
    old_web = RecallSnapshot.issue(source: source, term: term, channel: 'web')
    reset = { snapshot: snapshot, action_id: SecureRandom.uuid }
    2.times do
      post "/api/v1/sources/#{source.id}/reset_progress", params: reset, as: :json
      expect(json_response).to eq(learning_epoch: 1)
    end
    answer(term, old_web, 'remember')
    expect(response).to have_http_status(:conflict)
    expect(source.reload).to have_attributes(learning_epoch: 1, target_language: 'pt-BR')
    expect(other_term.reload).to have_attributes(learning_score: 0, next_review_at: nil)
  end

  it 'starts a new source cycle with every card unstarted and no review due', :aggregate_failures do
    source.update!(learning_epoch: 4)
    learnt = source.terms.create!(
      phrase: 'Tree', learning_score: 3, success_count: 6, learning_threshold: 3, rules_version: 1,
      learnt_at: 4.days.ago, spacing_step: 1, last_reviewed_at: 3.days.ago, last_notified_at: 3.days.ago,
      next_review_at: 1.hour.ago
    )
    learning = source.terms.create!(
      phrase: 'Branch', learning_score: 1, success_count: 2, learning_threshold: 3, rules_version: 1,
      last_reviewed_at: 1.hour.ago, last_notified_at: 1.hour.ago, next_review_at: 55.minutes.ago
    )
    unstarted = source.terms.create!(phrase: 'Root')
    source_path = "/api/v1/sources/#{source.id}"

    expect(source.terms.order(:id).pluck(:next_review_kind)).to eq(['long', 'short', nil])
    get source_path
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(terms_count: 3, learnt_count: 1, unlearnt_count: 2, learning_count: 1,
                                     new_count: 1, review_today_count: 2)
    request = { snapshot: json_response.fetch(:reset_progress_snapshot), action_id: SecureRandom.uuid }

    expect { post "#{source_path}/reset_progress", params: request, as: :json }
      .to change { source.reload.learning_epoch }.from(4).to(5)
    expect(response).to have_http_status(:ok)
    expect(json_response).to eq(learning_epoch: 5)
    expect(source.terms.order(:id).pluck(:next_review_kind)).to eq([nil, nil, nil])
    [learnt, learning, unstarted].each do |card|
      expect(card.reload).to have_attributes(
        learnt: false, learning_score: 0, success_count: 0, learnt_at: nil, last_reviewed_at: nil, last_notified_at: nil,
        next_review_at: nil, learning_threshold: nil, rules_version: nil, spacing_step: nil
      )
    end

    get source_path
    expect(response).to have_http_status(:ok)
    expect(json_response).to include(terms_count: 3, learnt_count: 0, unlearnt_count: 3, learning_count: 0,
                                     new_count: 3, review_today_count: 0)
  end

  it 'preserves dictionary cards and imported counts when resetting only the selected source', :aggregate_failures do
    sibling = owner.sources.create!(title: 'Other dictionary', learning_epoch: 2)
    translated = source.terms.create!(phrase: 'Bank', meaning: 'берег', learning_score: 3, success_count: 5,
                                      learnt_at: 3.days.ago, last_reviewed_at: 1.day.ago, next_review_at: 1.day.from_now)
    sibling_card = sibling.terms.create!(phrase: 'Bank', meaning: 'банк', learning_score: 3, success_count: 4,
                                        learnt_at: 2.days.ago, last_reviewed_at: 1.day.ago, next_review_at: 2.days.from_now)
    import_frequencies(source, { bank: 3, bridge: 2, valley: 1 }, selected_keys: %w[bank bridge])
    import_frequencies(sibling, { bank: 5 }, selected_keys: %w[bank])

    untranslated = source.terms.find_by!(phrase: 'Bridge')
    entries = dictionary_entries(source)
    expect(entries).to contain_exactly([translated.id, 'Bank', 'берег', 3], [untranslated.id, 'Bridge', nil, 2])
    sibling_entries = dictionary_entries(sibling)
    expect(sibling_entries).to eq([[sibling_card.id, 'Bank', 'банк', 5]])
    counts = SourcePhraseFrequency.where(source: [source, sibling]).order(:id)
    expect(counts.pluck(:source_id, :phrase_key, :occurrences)).to contain_exactly(
      [source.id, 'bank', 3], [source.id, 'bridge', 2], [source.id, 'valley', 1], [sibling.id, 'bank', 5]
    )

    source_path = "/api/v1/sources/#{source.id}"
    get source_path
    expect(response).to have_http_status(:ok)
    request = { snapshot: json_response.fetch(:reset_progress_snapshot), action_id: SecureRandom.uuid }
    expect { post "#{source_path}/reset_progress", params: request, as: :json }.not_to change {
      [counts.pluck(:id, :source_id, :phrase_key, :occurrences), sibling.reload.learning_epoch,
       sibling_card.reload.attributes]
    }
    expect(response).to have_http_status(:ok)
    expect(translated.reload).to have_attributes(learning_score: 0, success_count: 0, learnt_at: nil, next_review_at: nil)
    expect(dictionary_entries(source)).to match_array(entries)
    expect(dictionary_entries(sibling)).to eq(sibling_entries)
  end

  it 'returns a learnt dictionary card to the practice queue after Learn again', :aggregate_failures do
    freeze_time do
      term = source.terms.create!(phrase: 'Bank', meaning: 'берег', learnt_at: 3.days.ago,
                                  learning_score: 3, success_count: 5, next_review_at: 1.minute.ago)
      terms_path = "/api/v1/sources/#{source.id}/terms"
      reset_state = {
        id: term.id, learnt: false, learning_score: 0, success_count: 0, learnt_at: nil, next_review_at: nil
      }

      original = present_card
      expect(original.fetch(:card)).to include(id: term.id, learnt: true)
      outstanding = original.fetch(:snapshot)

      get terms_path, params: { learnt: true }
      learnt_card = json_response.fetch(:data).sole
      expect(learnt_card).to include(id: term.id, learnt: true)
      expect do
        answer(term, learnt_card.fetch(:learning_snapshot), 'learn_again', action_id: SecureRandom.uuid)
      end.not_to change { learnt_match.reload.attributes }
      expect(response).to have_http_status(:ok)
      expect(json_response.fetch(:card)).to include(reset_state)

      get terms_path, params: { learnt: true }
      expect(json_response.fetch(:data)).to be_empty
      get terms_path, params: { learnt: false }
      expect(json_response.fetch(:data).sole).to include(reset_state)

      expect { answer(term, outstanding, 'remember') }
        .not_to change { [term.reload.attributes, source.learning_actions.count] }
      expect(response).to have_http_status(:conflict)

      restarted = present_card
      expect(restarted.fetch(:card)).to include(reset_state.merge(next_review_at: 5.minutes.from_now.as_json))
      fresh = restarted.fetch(:snapshot)
      expect(fresh).not_to eq(outstanding)
      expect { answer(term, fresh, 'remember') }.to change { source.learning_actions.count }.by(1)
      expect(response).to have_http_status(:ok)
      expect(term.reload).to have_attributes(learning_score: 1, success_count: 1, learnt_at: nil)
    end
  end

  it 'keeps the remaining score when a stale Learn again follows an independent Forgot', :aggregate_failures do
    term = source.terms.create!(phrase: 'Bank', learnt_at: Time.current, learning_score: 3, success_count: 4)
    get "/api/v1/sources/#{source.id}/terms", params: { learnt: true }
    snapshot = json_response.fetch(:data).first.fetch(:learning_snapshot)

    push = RecallSnapshot.issue(source: source, term: term, channel: 'push')
    RecordRecall.new(user: owner, source: source, term_id: term.id, snapshot: push, action_id: nil,
                     answer: 'forgot').call
    expect(term.reload).to have_attributes(learnt_at: nil, content_version: 0, learning_epoch: 0,
                                           learning_score: 2, success_count: 4)

    action_id = SecureRandom.uuid
    expect { answer(term, snapshot, 'learn_again', action_id: action_id) }
      .not_to change { [term.reload.attributes, source.learning_actions.count] }
    expect(response).to have_http_status(:conflict)

    get "/api/v1/sources/#{source.id}/terms", params: { learnt: false }
    current_snapshot = json_response.fetch(:data).first.fetch(:learning_snapshot)
    answer(term, current_snapshot, 'remember', action_id: SecureRandom.uuid)
    expect(json_response[:card]).to include(learnt: true, learning_score: 3, success_count: 5)
  end

  it 'binds Learn again to the shown learnt transition while earlier web and push answers stay valid', :aggregate_failures do
    freeze_time do
      learnt_at = Time.current
      term = source.terms.create!(phrase: 'Bank', learnt_at: learnt_at, learning_score: 3,
                                  success_count: 3, next_review_at: 1.day.from_now)
      stale_reset = learnt_dictionary_snapshot
      earlier_web = present_card.fetch(:snapshot)
      earlier_push = RecallSnapshot.issue(source: source, term: term, channel: 'push')

      forget_in_push(term)
      expect(term.reload).to have_attributes(learning_score: 2, learnt_at: nil)
      answer(term, earlier_web, 'remember')
      expect(response).to have_http_status(:ok)
      expect(term.reload).to have_attributes(learning_score: 3, learnt_at: learnt_at, content_version: 0, learning_epoch: 0)

      expect { answer(term, stale_reset, 'learn_again', action_id: SecureRandom.uuid) }
        .not_to change { [term.reload.attributes, source.learning_actions.count] }
      expect(response).to have_http_status(:conflict)

      fresh_reset = learnt_dictionary_snapshot
      RecordRecall.new(user: owner, source: source, term_id: term.id, snapshot: earlier_push, action_id: nil,
                       answer: 'remember').call
      expect(term.reload).to have_attributes(learning_score: 3, success_count: 5, learnt_at: learnt_at, spacing_step: 1)

      action_id = SecureRandom.uuid
      answer(term, fresh_reset, 'learn_again', action_id: action_id)
      expect(response).to have_http_status(:ok)
      receipt = json_response
      expect(term.reload).to have_attributes(learning_score: 0, success_count: 0, learnt_at: nil, learning_epoch: 1)
      expect_receipt_replay(term, fresh_reset, 'learn_again', receipt, action_id: action_id)
    end
  end

  it 'expires an old Learn again when a matching card propagates a new learnt state', :aggregate_failures do
    freeze_time do
      learnt_at = Time.current
      term = source.terms.create!(phrase: 'Bank', meaning: 'берег', learnt_at: learnt_at,
                                  learning_score: 3, success_count: 3)
      other_source = owner.sources.create!(title: 'Matching source')
      match = other_source.terms.create!(phrase: 'BANK', meaning: 'берег', learning_score: 2)
      stale_reset = learnt_dictionary_snapshot

      forget_in_push(term)
      snapshot = RecallSnapshot.issue(source: other_source, term: match, channel: 'dictionary')
      post "/api/v1/sources/#{other_source.id}/terms/#{match.id}/recall",
           params: { snapshot: snapshot, answer: 'remember', action_id: SecureRandom.uuid }, as: :json
      expect(response).to have_http_status(:ok)
      expect(term.reload).to have_attributes(learning_score: 3, success_count: 3, learnt_at: learnt_at)

      expect { answer(term, stale_reset, 'learn_again', action_id: SecureRandom.uuid) }
        .not_to change { term.reload.attributes }
      expect(response).to have_http_status(:conflict)
    end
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
    expect(source.learning_actions).to be_empty
  end

  it 'returns the original receipt after a content edit but rejects an unanswered old presentation', :aggregate_failures do
    term = source.terms.create!(phrase: 'Bank', meaning: 'shore')
    completed = present_card[:snapshot]
    outstanding = present_card[:snapshot]
    answer(term, completed, 'remember')
    receipt = json_response

    patch "/api/v1/terms/#{term.id}", params: { term: { meaning: 'institution' } }, as: :json
    expect(response).to have_http_status(:accepted)
    expect_receipt_replay(term, completed, 'remember', receipt)
    answer(term, outstanding, 'remember')
    expect(response).to have_http_status(:conflict)
    expect(term.reload).to have_attributes(content_version: 1, learning_score: 0, success_count: 0)

    post practice_path, params: { answered_snapshot: completed }, as: :json
    expect(json_response).to include(answered_snapshot_current: false)
    expect(json_response[:card]).to include(meaning: 'institution', learning_score: 0)
  end

  it 'keeps a web receipt unchanged when a later push changes the score in the same learning context', :aggregate_failures do
    term = source.terms.create!(phrase: 'Bank', learning_score: 2, success_count: 2)
    web = present_card[:snapshot]
    answer(term, web, 'remember')
    receipt = json_response
    expect(receipt).to include(newly_learnt: true, card: a_hash_including(learning_score: 3))

    push = RecallSnapshot.issue(source: source, term: term.reload, channel: 'push')
    RecordRecall.new(user: owner, source: source, term_id: term.id, snapshot: push, action_id: nil,
                     answer: 'forgot').call
    expect_receipt_replay(term, web, 'remember', receipt)
    expect(term.reload).to have_attributes(content_version: 0, learning_epoch: 0, learning_score: 2,
                                           success_count: 3, learnt_at: nil)

    post practice_path, params: { answered_snapshot: web }, as: :json
    expect(json_response).to include(learning_epoch: 0, answered_snapshot_current: true, answered_card_learnt: false)
    expect(json_response[:card]).to include(learning_score: 2)
  end

  %w[card source].each do |scope|
    it "preserves learnt matches in other sources after a #{scope} reset", :aggregate_failures do
      term = source.terms.create!(
        phrase: 'Bank', meaning: 'берег', learning_score: 3, learning_threshold: 3, rules_version: 1,
        success_count: 5, learnt_at: 3.days.ago, spacing_step: 1, next_review_at: 2.days.from_now,
        last_reviewed_at: 1.day.ago, last_notified_at: 1.day.ago
      )

      expect { reset_progress(term, scope) }.not_to change { learnt_match.reload.attributes }

      expect(response).to have_http_status(:ok)
      expect(term.reload).to have_attributes(
        learning_score: 0, success_count: 0, learnt: false, learnt_at: nil, learning_threshold: nil, rules_version: nil,
        spacing_step: nil, next_review_at: nil, last_reviewed_at: nil, last_notified_at: nil
      )
    end
  end

  { 'card' => 'remember', 'source' => 'forgot' }.each do |scope, review|
    it "keeps confirmed #{review} receipts and rejects unapplied answers after a #{scope} reset", :aggregate_failures do
      term = source.terms.create!(phrase: 'Bank', learning_score: 2)
      completed = RecallSnapshot.issue(source: source, term: term, channel: 'web')
      outstanding = RecallSnapshot.issue(source: source, term: term, channel: 'web')
      answer(term, completed, review)
      receipt = json_response
      expect(receipt[:card]).to include(learning_score: scope == 'card' ? 3 : 1)

      reset_progress(term, scope)
      expect(response).to have_http_status(:ok)
      expect_receipt_replay(term, completed, review, receipt)

      answer(term, completed, review == 'remember' ? 'forgot' : 'remember')
      expect(response).to have_http_status(:conflict)
      answer(term, outstanding, 'forgot')
      expect(response).to have_http_status(:conflict)
      expect(term.reload).to have_attributes(learning_score: 0, success_count: 0,
                                             next_review_at: nil, last_reviewed_at: nil)

      post practice_path, params: { answered_snapshot: completed }, as: :json
      expect(json_response).to include(answered_snapshot_current: false)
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
        expect(card).to include(id: term.id, meaning: nil, learning_score: score - 1, learnt_at: nil)

        snapshot = card.fetch(:learning_snapshot)
        action_id = SecureRandom.uuid
        answer(term, snapshot, 'remember', action_id: action_id)

        expect(response).to have_http_status(:ok)
        receipt = json_response
        learnt = score == 3
        expect(receipt).to include(newly_learnt: learnt)
        expect(receipt.fetch(:card)).to include(
          id: term.id, meaning: nil, learning_score: score, success_count: score, learnt: learnt,
          learnt_at: learnt ? Time.current.as_json : nil,
          next_review_at: (learnt ? 1.day : 5.minutes).from_now.as_json
        )
        expect_receipt_replay(term, snapshot, 'remember', receipt, action_id: action_id)
      end

      get dictionary_path, params: { learnt: true }
      expect(response).to have_http_status(:ok)
      expect(json_response.fetch(:data).sole).to include(id: term.id, meaning: nil, learning_score: 3,
                                                        learnt_at: Time.current.as_json, next_review_at: 1.day.from_now.as_json)
      expect(source.learning_actions.count).to eq(3)
      expect(untranslated_match.reload.attributes).to eq(original_match)
    end
  end

  it 'propagates learnt state to exact translated pairs at the dictionary threshold', :aggregate_failures do
    freeze_time do
      term = source.terms.create!(phrase: 'Bank', meaning: 'берег')
      other_source = owner.sources.create!(title: 'Other dictionary')
      last_reviewed_at = 1.minute.ago
      match = other_source.terms.create!(phrase: 'BANK', meaning: 'берег', learning_score: 1, success_count: 1,
                                         last_reviewed_at: last_reviewed_at, next_review_at: 4.minutes.from_now)
      learnt_source = owner.sources.create!(title: 'Learnt dictionary')
      already_learnt = learnt_source.terms.create!(
        phrase: 'bank', meaning: 'берег', learning_score: 3, learning_threshold: 3, rules_version: 1,
        learnt_at: 4.days.ago, spacing_step: 2, next_review_at: 6.days.from_now,
        last_reviewed_at: 1.day.ago, last_notified_at: 2.days.ago, success_count: 6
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
          newly_learnt: false, card: a_hash_including(learning_score: score, success_count: score)
        )
        expect_receipt_replay(term, snapshot, 'remember', receipt, action_id: action_id)
        expect(term.reload.learning_score).to eq(score)
        travel 1.minute
      end

      action_id = SecureRandom.uuid
      answer(term, snapshot, 'remember', action_id: action_id)
      expect(response).to have_http_status(:ok)
      receipt = json_response
      expect(receipt).to include(newly_learnt: true, card: a_hash_including(learning_score: 3, success_count: 3))
      expect(match.reload).to have_attributes(
        learnt: true, learning_score: 3, learning_threshold: 3, learnt_at: Time.current, next_review_at: 1.day.from_now,
        next_review_kind: 'long', spacing_step: 0, success_count: 1, last_reviewed_at: last_reviewed_at
      )
      match_state = match.attributes

      travel 1.minute
      expect_receipt_replay(term, snapshot, 'remember', receipt, action_id: action_id)
      expect(term.reload.learning_score).to eq(3)
      expect(match.reload.attributes).to eq(match_state)
      expect(independent_cards.map { |card| card.reload.attributes }).to eq(independent_states)
    end
  end

  it 'lists exact learnt pairs with a fresh schedule after manual creation and Excel import', :aggregate_failures do
    allow(ENV).to receive(:fetch).and_call_original
    allow(ENV).to receive(:fetch).with('RECALL_SCORE_THRESHOLD').and_return('4')

    freeze_time do
      source.terms.create!(
        phrase: 'Bank', meaning: 'берег', learning_score: 3, learning_threshold: 3, rules_version: 1, success_count: 6,
        learnt_at: 4.days.ago, spacing_step: 2, next_review_at: 6.days.from_now,
        last_reviewed_at: 1.day.ago, last_notified_at: 2.days.ago
      )
      foreign_source = create(:user).sources.create!(title: 'Foreign dictionary')
      foreign_source.terms.create!(phrase: 'BANK', meaning: 'банк', learnt_at: 1.day.ago)
      manual_learnt_state = {
        learnt: true, learning_score: 4, learning_threshold: 4, success_count: 0,
        learnt_at: Time.current.as_json, next_review_at: 1.day.from_now.as_json, next_review_kind: 'long'
      }

      manual_source = owner.sources.create!(title: 'Later dictionary')
      post '/api/v1/terms',
           params: { term: { source_id: manual_source.id, phrase: 'bank', meaning: 'берег' } }, as: :json
      expect(response).to have_http_status(:created)
      manual_card = json_response.sole
      expect(manual_card).to include(phrase: 'bank', meaning: 'берег', **manual_learnt_state)

      post '/api/v1/terms',
           params: { term: { source_id: manual_source.id, phrase: 'bank', meaning: 'банк' } }, as: :json
      expect(response).to have_http_status(:created)
      expect(json_response.sole).to include(learnt: false, learning_score: 0, learnt_at: nil, next_review_at: nil)

      travel 1.hour
      imported_learnt_state = manual_learnt_state.merge(
        learnt_at: Time.current.as_json, next_review_at: 1.day.from_now.as_json
      )
      import_source = owner.sources.create!(title: 'Imported dictionary')
      rows = [
        { source_id: import_source.id, phrase: 'BANK', meaning: 'берег', row_number: 7 },
        { source_id: import_source.id, phrase: 'BANK', meaning: 'банк', row_number: 8 }
      ]
      post '/api/v1/terms', params: { terms: rows }, as: :json
      expect(response).to have_http_status(:created)
      imported_cards = json_response
      expect(imported_cards).to match([
        a_hash_including(phrase: 'BANK', meaning: 'берег', **imported_learnt_state),
        a_hash_including(phrase: 'BANK', meaning: 'банк', learnt: false, learning_score: 0, learnt_at: nil,
                         next_review_at: nil)
      ])

      created_cards = [
        [manual_source, manual_card, manual_learnt_state],
        [import_source, imported_cards.first, imported_learnt_state]
      ]
      created_cards.each do |destination, created_card, learnt_state|
        card_id = created_card.fetch(:id)
        get "/api/v1/sources/#{destination.id}/terms", params: { learnt: true }
        expect(response).to have_http_status(:ok)
        expect(json_response.fetch(:data)).to match([
          a_hash_including(id: card_id, source_id: destination.id, **learnt_state)
        ])
        expect(destination.terms.find(card_id)).to have_attributes(learning_threshold: 4, spacing_step: 0,
                                                                  last_reviewed_at: nil, last_notified_at: nil)
      end
    end
  end

  it 'starts a re-added card with fresh scheduling for the matching learnt pair', :aggregate_failures do
    freeze_time do
      original = source.terms.create!(phrase: 'Don’t', meaning: 'не треба', learnt_at: 8.days.ago,
                                      learning_score: 3, success_count: 7, last_reviewed_at: 1.day.ago,
                                      last_notified_at: 1.day.ago, spacing_step: 2, next_review_at: 6.days.from_now)
      other = owner.sources.create!(title: 'Matching dictionary')
      other.terms.create!(phrase: "DON'T", meaning: 'не треба', learnt_at: 4.days.ago, next_review_at: 3.days.from_now)

      delete "/api/v1/terms/#{original.id}", as: :json
      expect(response).to have_http_status(:ok)

      post '/api/v1/terms', params: { term: { source_id: source.id, phrase: "don't", meaning: 'не треба' } }, as: :json
      expect(response).to have_http_status(:created)
      replacement = source.terms.sole
      expect(replacement.id).not_to eq(original.id)
      expect(replacement).to have_attributes(learnt: true, learnt_at: Time.current, learning_score: 3, success_count: 0,
                                            spacing_step: 0, next_review_at: 1.day.from_now, last_reviewed_at: nil,
                                            last_notified_at: nil)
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
    frequencies = counts.map { |key, occurrences| { key:, occurrences: } }
    post '/api/v1/text_imports', params: { source_id: dictionary.id, frequencies: }, as: :json
    expect(response).to have_http_status(:ok)
    post "/api/v1/text_imports/#{json_response.fetch(:id)}/confirm", params: { selected_keys: }, as: :json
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

  def expect_receipt_replay(term, snapshot, result, receipt, **arguments)
    expect { answer(term, snapshot, result, **arguments) }
      .not_to change { [source.reload.attributes, term.reload.attributes, source.learning_actions.count] }
    expect(response).to have_http_status(:ok)
    expect(json_response).to eq(receipt)
  end

  def learnt_dictionary_snapshot
    get "/api/v1/sources/#{source.id}/terms", params: { learnt: true }
    json_response.fetch(:data).first.fetch(:learning_snapshot)
  end

  def forget_in_push(term)
    snapshot = RecallSnapshot.issue(source: source, term: term, channel: 'push')
    RecordRecall.new(user: owner, source: source, term_id: term.id, snapshot: snapshot, action_id: nil,
                     answer: 'forgot').call
  end
end
