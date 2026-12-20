# frozen_string_literal: true

RSpec.describe Api::V1::TermsController, type: :controller do
  describe '#progress' do
    let(:user) { create(:user) }
    let(:source) { Source.create!(user: user, title: 'My source') }

    before { sign_in(user) }

    it 'aggregates currently learnt terms by their learnt_at date', :aggregate_failures do
      source.terms.create!(phrase: 'learnt today', meaning: 'today', learnt_at: Time.current)
      source.terms.create!(phrase: 'learnt yesterday', meaning: 'yesterday', learnt_at: 1.day.ago)
      source.terms.create!(phrase: 'forgotten', meaning: 'forgotten', learnt_at: nil)

      get :progress, params: { period: 'week' }

      expect(response).to have_http_status(:ok)
      expect(json_response[:learntPerPeriod].sum { |point| point[:count] }).to eq(2)
      expect(json_response[:cumulative].last[:count]).to eq(2)
    end

    it 'supports month, year, all-time, and default periods', :aggregate_failures do
      source.terms.create!(phrase: 'learnt', meaning: 'learnt', learnt_at: 2.months.ago)

      %w[month year all invalid].each do |period|
        get :progress, params: { period: period == 'invalid' ? 'invalid' : period }
        expect(response).to have_http_status(:ok)
        expect(json_response[:learntPerPeriod]).to be_an(Array)
        expect(json_response[:cumulative]).to be_an(Array)
      end
    end

    it 'returns empty progress buckets for all-time with no learnt terms' do
      get :progress, params: { period: 'all' }

      expect(response).to have_http_status(:ok)
      expect(json_response[:learntPerPeriod].sum { |point| point[:count] }).to eq(0)
      expect(json_response[:cumulative].last[:count]).to eq(0)
    end
  end

  describe '#create' do
    let(:user) { create(:user) }
    let(:source) { Source.create!(user: user, title: 'My source') }

    before do
      sign_in(user)
      allow(controller).to receive(:current_user).and_return(user)
    end

    it 'returns unprocessable content with validation errors when adding a card raises RecordInvalid' do
      invalid_term = Term.new(source: source, phrase: nil, meaning: nil, priority: 1)
      invalid_term.validate
      exception = ActiveRecord::RecordInvalid.new(invalid_term)

      allow(user.sources).to receive(:find_by).with(id: source.id).and_return(source)
      allow(source).to receive(:add_card!).and_raise(exception)

      post :create, params: { term: { phrase: 'hola', source_id: source.id } }

      expect(response).to have_http_status(:unprocessable_content)
      expect(json_response[:errors]).to include('Phrase or meaning must be present')
    end
  end

  describe '#update' do
    let(:user) { create(:user) }
    let(:source) { Source.create!(user: user, title: 'My source') }
    let(:term) { source.terms.create!(phrase: 'hola', meaning: 'hello') }

    before do
      sign_in(user)
    end

    it 'returns unprocessable content with validation errors when update fails' do
      patch :update, params: { id: term.id, term: { phrase: '', meaning: '' } }

      expect(response).to have_http_status(:unprocessable_content)
      expect(json_response[:errors]).to include('Phrase or meaning must be present')
    end
  end

  describe '#destroy' do
    let(:user) { create(:user) }
    let(:source) { Source.create!(user: user, title: 'My source') }
    let(:term) { source.terms.create!(phrase: 'hola', meaning: 'hello') }
    let(:errors) { ['Cannot delete term'] }

    before do
      sign_in(user)
      allow(controller).to receive(:current_user).and_return(user)

      terms_assoc = instance_double(ActiveRecord::Associations::CollectionProxy)
      allow(user).to receive(:terms).and_return(terms_assoc)
      allow(terms_assoc).to receive(:find).with(term.id.to_s).and_return(term)

      errors_obj = instance_double(ActiveModel::Errors, full_messages: errors, of_kind?: false)
      allow(term).to receive_messages(destroy: false, errors: errors_obj)
    end

    it 'returns unprocessable content with errors when destroy fails' do
      delete :destroy, params: { id: term.id }

      expect(response).to have_http_status(:unprocessable_content)
      expect(json_response[:errors]).to eq(errors)
    end
  end
end
