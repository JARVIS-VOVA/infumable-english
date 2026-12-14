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
end
