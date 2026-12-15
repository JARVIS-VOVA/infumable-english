# frozen_string_literal: true

RSpec.describe 'Upcoming terms', type: :request do
  let(:user) { create(:user) }
  let(:source) { user.sources.create!(title: 'Vocabulary') }

  it 'returns the next 10 unlearnt terms in priority order when scope=upcoming', :aggregate_failures do
    sign_in(user)
    12.times { |index| source.terms.create!(phrase: "Word #{index}", priority: index + 1) }
    source.terms.create!(phrase: 'Learnt', priority: 99, learnt_at: Time.current)

    get '/api/v1/terms', params: { scope: 'upcoming' }

    expect(response).to have_http_status(:ok)
    body = response.parsed_body
    expect(body.fetch('data').size).to eq(10)
    expect(body.fetch('data').first.fetch('phrase')).to eq('Word 11')
    expect(body.fetch('meta')).to eq('currentPage' => 1, 'totalPages' => 1, 'totalCount' => 10)
  end

  it 'marks a term as known via mark_learnt' do
    sign_in(user)
    term = source.terms.create!(phrase: 'Anchor', priority: 1)

    post "/api/v1/terms/#{term.id}/mark_learnt", as: :json

    expect(response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(learnt?: true, success_count: 3)
  end

  it 'adds one point when the word is remembered once' do
    sign_in(user)
    term = source.terms.create!(phrase: 'Anchor', priority: 1)

    post "/api/v1/terms/#{term.id}/mark_learnt", params: { answer: 'remember' }, as: :json

    expect(response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(learnt?: false, success_count: 1)
    expect(term.last_reviewed_at).to be_present
  end

  it 'returns a learnt word to learning' do
    sign_in(user)
    term = source.terms.create!(phrase: 'Anchor', priority: 1, success_count: 3, learnt_at: Time.current)

    post "/api/v1/terms/#{term.id}/mark_learnt", params: { answer: 'learn_again' }, as: :json

    expect(response).to have_http_status(:ok)
    expect(term.reload).to have_attributes(learnt?: false, success_count: 0, last_reviewed_at: nil)
  end

  it 'rejects an unsupported dictionary answer' do
    sign_in(user)
    term = source.terms.create!(phrase: 'Anchor', priority: 1)

    post "/api/v1/terms/#{term.id}/mark_learnt", params: { answer: 'forgot' }, as: :json

    expect(response).to have_http_status(:bad_request)
    expect(term.reload.learnt_at).to be_nil
  end
end
