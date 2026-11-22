# frozen_string_literal: true

require 'swagger_helper'

# rubocop:disable RSpec/MultipleMemoizedHelpers
RSpec.describe 'api/v1/sources', type: :request do
  let(:current_user) { create(:user) }

  before { sign_in current_user }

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
              is_public: { type: :boolean }
            },
            required: ['title']
          }
        },
        required: ['source']
      }

      response 201, 'source created' do
        let(:source) { { source: { title: 'Spanish basics', is_public: false } } }

        run_test! do
          expect(json_response).to include(push_enabled: false)
          expect(Source.where(user: current_user, title: 'Spanish basics')).to exist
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
        let!(:public_source) { Source.create!(user: owner, title: 'Public source', is_public: true) }
        let!(:private_source) { Source.create!(user: owner, title: 'Private source', is_public: false) }

        run_test! do |response|
          ids = json_response[:data].map { |item| item[:id] }
          expect(ids).to include(public_source.id)
          expect(ids).not_to include(private_source.id)
        end
      end
    end
  end

  path '/api/v1/sources/{id}' do
    parameter name: :id, in: :path, type: :integer

    get '#show' do
      tags 'Sources'
      produces 'application/json'
      description 'Returns source details and card counts. Learning counts and the push setting are owner-only.'

      response 200, 'source found' do
        let(:existing_source) { Source.create!(user: current_user, title: 'Source to show') }
        let(:id) { existing_source.id }

        run_test!
      end

      response 403, 'forbidden for private source from other user' do
        let(:existing_source) { Source.create!(user: create(:user), title: 'Hidden source', is_public: false) }
        let(:id) { existing_source.id }

        run_test!
      end
    end

    patch '#update' do
      tags 'Sources'
      consumes 'application/json'
      description 'Updates source settings. Changing the target language preserves cards and learning progress.'
      parameter name: :source, in: :body, schema: {
        type: :object,
        properties: {
          source: {
            type: :object,
            properties: {
              title: { type: :string },
              is_public: { type: :boolean },
              push_enabled: { type: :boolean, description: 'Allows this source to participate in account push reminders.' },
              target_language: { type: :string, nullable: true, example: 'uk',
                                 description: 'Language code with optional script and region. Null clears it.' }
            }
          }
        },
        required: ['source']
      }

      response 202, 'source updated' do
        let(:existing_source) { Source.create!(user: current_user, title: 'Old title') }
        let(:id) { existing_source.id }
        let(:source) { { source: { title: 'New title', target_language: ' PT-BR ' } } }

        run_test! do
          expect(json_response).to include(title: 'New title', target_language: 'pt-br')
          expect(existing_source.reload).to have_attributes(title: 'New title', target_language: 'pt-br')
        end
      end

      response 404, 'source belongs to another user' do
        let(:existing_source) { Source.create!(user: create(:user), title: 'Public source', is_public: true) }
        let(:id) { existing_source.id }
        let(:source) { { source: { target_language: 'pl' } } }

        run_test! do
          expect(existing_source.reload.target_language).to be_nil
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

  describe 'PATCH source target language' do
    let(:existing_source) { current_user.sources.create!(title: 'Dictionary', target_language: 'uk') }
    let(:path) { "/api/v1/sources/#{existing_source.id}" }

    it 'supports clearing the language' do
      patch path, params: { source: { target_language: nil } }, as: :json

      expect(response).to have_http_status(:accepted)
      expect(json_response).to include(target_language: nil)
      expect(existing_source.reload.target_language).to be_nil
    end

    it 'updates other settings when the language is unset' do
      existing_source.update!(target_language: nil)
      patch path, params: { source: { title: 'Revised dictionary' } }, as: :json

      expect(response).to have_http_status(:accepted)
      expect(existing_source.reload).to have_attributes(title: 'Revised dictionary', target_language: nil)
    end

    it 'preserves a preexisting mixed-case language when updating other source settings' do
      Source.where(id: existing_source.id).update_all("target_language = 'pt-BR'")

      patch path, params: { source: { title: 'Revised dictionary', is_public: true } }, as: :json

      expect(response).to have_http_status(:accepted)
      expect(json_response).to include(title: 'Revised dictionary', is_public: true, target_language: 'pt-BR')
      expect(existing_source.reload.target_language).to eq('pt-BR')
    end

    [12, true, ['pl'], { code: 'pl' }, 'Polish'].each do |value|
      it "rejects #{value.inspect} without saving other changes" do
        patch path, params: { source: { target_language: value, is_public: true } }, as: :json

        expect(response).to have_http_status(:unprocessable_content)
        expect(json_response[:errors]).to include(a_string_starting_with('Target language'))
        expect(existing_source.reload).to have_attributes(target_language: 'uk', is_public: false)
      end
    end
  end

  it 'rejects an invalid source push setting without changing other settings' do
    source = current_user.sources.create!(title: 'Dictionary')

    patch "/api/v1/sources/#{source.id}", params: { source: { push_enabled: 'on', is_public: true } }, as: :json

    expect(response).to have_http_status(:unprocessable_content)
    expect(source.reload).to have_attributes(push_enabled: false, is_public: false, settings_revision: 0)
  end

  path '/api/v1/sources/{id}/terms' do
    parameter name: :id, in: :path, type: :integer

    get '#terms' do
      tags 'Sources'
      produces 'application/json'
      description 'Returns up to ten cards. Learning fields and the learnt filter are available to the owner only.'
      parameter name: :page, in: :query, type: :integer, required: false
      parameter name: :learnt, in: :query, type: :boolean, required: false

      response 200, 'source terms page returned' do
        let(:id) { Source.create!(user: current_user, title: 'Source to show').id }

        run_test! do
          expect(json_response).to eq(
            data: [],
            meta: { current_page: 1, next_page: nil, prev_page: nil, total_pages: 1, total_count: 0, per_page: 10 }
          )
        end
      end

      response 403, 'forbidden for private source from other user' do
        let(:id) { Source.create!(user: create(:user), title: 'Hidden source', is_public: false).id }

        run_test!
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
        let(:original_source) { Source.create!(user: owner, title: 'Clone me', is_public: true) }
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
