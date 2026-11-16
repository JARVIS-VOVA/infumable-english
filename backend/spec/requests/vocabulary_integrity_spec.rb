# frozen_string_literal: true

RSpec.describe 'Vocabulary data integrity', type: :request do
  let(:user) { create(:user) }
  let(:source) { Source.create!(user: user, title: 'My words') }

  before { sign_in(user) }

  it 'keeps source pagination totals accurate beyond the first page' do
    5.times { |n| Term.create!(user: user, source: source, phrase: "word #{n}") }

    get '/api/v1/terms', params: { source_id: source.id, per_page: 2, page: 2 }

    expect(json_response[:data].size).to eq(2)
    expect(json_response[:meta]).to include(total_count: 5, total_pages: 3, current_page: 2)
  end

  it 'does not return another accounts private terms through user_id' do
    other = create(:user)
    private_source = Source.create!(user: other, title: 'Private')
    Term.create!(user: other, source: private_source, phrase: 'private word')

    get '/api/v1/terms', params: { user_id: other.id, source_id: private_source.id }

    expect(response).to have_http_status(:ok)
    expect(json_response[:data]).to be_empty
  end

  it 'returns source counts without loading every term into memory' do
    Term.create!(user: user, source: source, phrase: 'hello')
    selects = []
    subscriber = ->(_name, _start, _finish, _id, payload) { selects << payload[:sql] }

    ActiveSupport::Notifications.subscribed(subscriber, 'sql.active_record') { get '/api/v1/sources' }

    expect(json_response[:data].first[:terms_count]).to eq(1)
    expect(selects.grep(/SELECT "terms"\.\*/)).to be_empty
  end

  it 'does not expose emails or notification schedules through public profiles' do
    get "/api/v1/users/#{user.id}"

    expect(json_response).to eq(id: user.id, username: user.username)
  end

  it 'rejects a null notification setting instead of raising a database exception' do
    patch '/api/v1/current_user', params: { user: { notifications_enabled: nil } }, as: :json
    expect(response).to have_http_status(:unprocessable_content)
  end

  it 'rejects a null source visibility instead of raising a database exception' do
    patch "/api/v1/sources/#{source.id}", params: { source: { is_public: nil } }, as: :json
    expect(response).to have_http_status(:unprocessable_content)
  end
end
