# frozen_string_literal: true

require 'swagger_helper'

# rubocop:disable RSpec/MultipleMemoizedHelpers
RSpec.describe 'api/v1/sources', type: :request do
  let(:current_user) { create(:user) }

  before { sign_in current_user }

  it 'rejects importing inline text when creating a source', :aggregate_failures do
    post '/api/v1/sources', params: { source: { title: 'Import attempt', text: 'some words' } }, as: :json

    expect(response).to have_http_status(:unprocessable_content)
    expect(json_response).to eq(errors: ['Preview and confirm text imports before saving.'])
    expect(current_user.sources).to be_empty
  end

  it 'creates a source without a description' do
    post '/api/v1/sources', params: { source: { title: 'No description' } }, as: :json

    expect(response).to have_http_status(:created)
    expect(current_user.sources.find_by(title: 'No description')).to have_attributes(description: nil)
  end

  it 'clears a source description when it is blank' do
    source = current_user.sources.create!(title: 'Keep title', description: 'Remove me')

    patch "/api/v1/sources/#{source.id}", params: { source: { description: '' } }, as: :json

    expect(response).to have_http_status(:accepted)
    expect(json_response).to include(title: 'Keep title', description: nil)
    expect(source.reload).to have_attributes(title: 'Keep title', description: nil)
  end

  path '/api/v1/sources' do
    get '#index' do
      tags 'Sources'
      produces 'application/json'

      response 200, 'sources list returned' do
        let!(:source) { Source.create!(user: current_user, title: 'Spanish basics') }

        run_test! do |response|
          expect(json_response[:data].map { |item| item[:id] }).to include(source.id)
        end
      end
    end

    post '#create' do
      tags 'Sources'
      consumes 'application/json'
      parameter name: :source, in: :body, schema: {
        type: :object,
        properties: {
          source: {
            type: :object,
            properties: {
              title: { type: :string },
              description: { type: :string, nullable: true }
            },
            required: ['title']
          }
        },
        required: ['source']
      }

      response 201, 'source created' do
        let(:source) { { source: { title: 'Spanish basics', description: 'Spanish podcast episode 12' } } }

        run_test! do
          expect(Source.where(user: current_user, title: 'Spanish basics', description: 'Spanish podcast episode 12')).to exist
        end
      end

      response 422, 'invalid payload' do
        let(:source) { { source: { title: '' } } }

        run_test!
      end
    end
  end

  path '/api/v1/sources/public' do
    get '#public_index' do
      tags 'Sources'
      produces 'application/json'

      response 200, 'public sources returned' do
        let(:owner) { create(:user) }
        let!(:public_source) { Source.create!(user: owner, title: 'Public source') }
        let!(:another_source) { Source.create!(user: owner, title: 'Another source') }

        run_test! do |response|
          ids = json_response[:data].map { |item| item[:id] }
          expect(ids).to include(public_source.id)
          expect(ids).to include(another_source.id)
        end
      end
    end
  end

  path '/api/v1/sources/{id}' do
    parameter name: :id, in: :path, type: :integer

    get '#show' do
      tags 'Sources'
      produces 'application/json'
      description 'Returns source details and card counts. Learning counts are owner-only.'

      response 200, 'source found' do
        let(:existing_source) { Source.create!(user: current_user, title: 'Source to show') }
        let(:id) { existing_source.id }

        run_test!
      end
    end

    patch '#update' do
      tags 'Sources'
      consumes 'application/json'
      description 'Updates the source title and description.'
      parameter name: :source, in: :body, schema: {
        type: :object,
        properties: {
          source: {
            type: :object,
            properties: {
              title: { type: :string },
              description: { type: :string, nullable: true }
            }
          }
        },
        required: ['source']
      }

      response 202, 'source updated' do
        let(:existing_source) { Source.create!(user: current_user, title: 'Old title', description: 'Old description') }
        let(:id) { existing_source.id }
        let(:source) { { source: { title: 'New title', description: 'New description' } } }

        run_test! do
          expect(json_response).to include(title: 'New title', description: 'New description')
          expect(existing_source.reload).to have_attributes(title: 'New title', description: 'New description')
        end
      end

      response 404, 'source belongs to another user' do
        let(:existing_source) { Source.create!(user: create(:user), title: 'Public source') }
        let(:id) { existing_source.id }
        let(:source) { { source: { title: 'Unauthorized rename' } } }

        run_test! do
          expect(existing_source.reload.title).to eq('Public source')
        end
      end

      response 422, 'source update invalid payload' do
        let(:existing_source) { Source.create!(user: current_user, title: 'Old title') }
        let(:id) { existing_source.id }
        let(:source) { { source: { title: '' } } }

        run_test! do |_response|
          expect(json_response[:errors]).to include("Title can't be blank")
        end
      end
    end

    delete '#destroy' do
      tags 'Sources'

      response 204, 'source destroyed' do
        let(:existing_source) { Source.create!(user: current_user, title: 'To remove') }
        let(:id) { existing_source.id }

        run_test! do
          expect(Source.where(id: id)).not_to exist
        end
      end
    end
  end

  path '/api/v1/sources/{id}/terms' do
    parameter name: :id, in: :path, type: :integer

    get '#terms' do
      tags 'Sources'
      produces 'application/json'
      description 'Returns up to ten cards. Learning fields and the learnt filter are available to the owner only.'
      parameter name: :page, in: :query, type: :integer, required: false
      parameter name: :learnt, in: :query, type: :boolean, required: false
      parameter name: :search, in: :query, type: :string, required: false

      response 200, 'source terms page returned' do
        let(:id) { Source.create!(user: current_user, title: 'Source to show').id }

        run_test! do
          expect(json_response).to eq(
            data: [],
            meta: { current_page: 1, next_page: nil, prev_page: nil, total_pages: 1, total_count: 0, per_page: 20 }
          )
        end
      end
    end
  end

  path '/api/v1/sources/{id}/clone' do
    parameter name: :id, in: :path, type: :integer

    post '#clone' do
      tags 'Sources'
      consumes 'application/json'

      response 201, 'source cloned' do
        let(:owner) { create(:user) }
        let(:original_source) { Source.create!(user: owner, title: 'Clone me') }
        let!(:original_term) { original_source.terms.create!(phrase: 'hola', priority: 2) }
        let(:id) { original_source.id }

        run_test! do |response|
          original_term
          expect(json_response[:user_id]).to eq(current_user.id)
          expect(json_response[:title]).to eq('Clone me')
        end
      end
    end
  end
end
# rubocop:enable RSpec/MultipleMemoizedHelpers
