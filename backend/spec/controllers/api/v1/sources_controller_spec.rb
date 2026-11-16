# frozen_string_literal: true

RSpec.describe Api::V1::SourcesController, type: :controller do
  describe 'analysis failure' do
    let(:user) { create(:user) }
    let(:processor) { instance_double(SourceProcessor) }

    before do
      sign_in(user)
      invalid_term = Term.new
      invalid_term.validate
      allow(SourceProcessor).to receive(:new).and_return(processor)
      allow(processor).to receive(:call).and_raise(ActiveRecord::RecordInvalid.new(invalid_term))
    end

    it 'rolls back source creation if extracting its terms fails' do
      expect do
        post :create, params: { source: { title: 'Should not remain', text: 'hello' } }
      end.not_to change(Source, :count)

      expect(response).to have_http_status(:unprocessable_content)
    end

    it 'returns validation errors when analysing an existing source fails' do
      source = Source.create!(user: user, title: 'Existing')

      post :analyze, params: { id: source.id, source: { text: 'hello' } }

      expect(response).to have_http_status(:unprocessable_content)
      expect(json_response[:errors]).not_to be_empty
    end
  end

  describe '#destroy' do
    let(:user) { create(:user) }
    let(:source) { Source.create!(user: user, title: 'Undeletable source') }
    let(:errors) { ['Cannot delete source'] }

    before do
      sign_in(user)
      allow(controller).to receive(:current_user).and_return(user)

      sources_assoc = instance_double(ActiveRecord::Associations::CollectionProxy)
      allow(user).to receive(:sources).and_return(sources_assoc)
      allow(sources_assoc).to receive(:find).with(source.id.to_s).and_return(source)

      errors_obj = instance_double(ActiveModel::Errors, full_messages: errors)
      allow(source).to receive_messages(destroy: false, errors: errors_obj)
    end

    it 'returns unprocessable content when destroy fails' do
      delete :destroy, params: { id: source.id }

      expect(response).to have_http_status(:unprocessable_content)
    end

    it 'returns model errors when destroy fails' do
      delete :destroy, params: { id: source.id }

      expect(json_response[:errors]).to eq(errors)
    end
  end
end
