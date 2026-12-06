# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'api/v1/text_imports', type: :request do
  let(:user) { create(:user) }

  before { sign_in(user) }

  path '/api/v1/text_imports' do
    post 'Save the selected words' do
      tags 'Sources'
      consumes 'application/json'
      description 'Send aggregate word counts produced locally from TXT, SRT, VTT, EPUB or pasted text. ' \
                  'Provide the ID of a Source owned by the current user. ' \
                  'Counts are added to the priority of each submitted word.'
      parameter name: :input, in: :body, schema: {
        type: :object,
        additionalProperties: false,
        properties: {
          source_id: { type: :integer, format: :int64, minimum: 1 },
          frequencies: {
            type: :array, minItems: 1,
            description: 'One entry per normalized word.',
            items: {
              type: :object, additionalProperties: false,
              properties: {
                key: { type: :string, description: 'NFC lowercase word candidate with ASCII internal apostrophes. ' \
                                                   'Exclude emoji, variation selectors and enclosing marks.' },
                occurrences: { type: :integer, minimum: 1, maximum: TextImportFrequencies::MAX_SAFE_INTEGER }
              },
              required: %w[key occurrences]
            }
          }
        },
        required: %w[source_id frequencies]
      }

      response 200, 'saved source returned' do
        schema type: :object, required: %w[id title terms_count], properties: {
          id: { type: :integer }, title: { type: :string }, terms_count: { type: :integer }
        }
        let(:source) { user.sources.create!(title: 'Dictionary') }
        let(:input) { { source_id: source.id, frequencies: [{ key: 'king', occurrences: 2 }] } }

        run_test! do
          expect(json_response).to include(id: source.id, title: 'Dictionary', terms_count: 1)
        end
      end

      response 400, 'invalid JSON import, destination, or no recognizable word keys' do
        let(:input) { { source_id: [], frequencies: [{ key: 'king', occurrences: 2 }] } }

        run_test!
      end

      response 404, 'Source missing or not owned by the current user' do
        let(:input) { { source_id: create(:user).sources.create!(title: 'Other dictionary').id,
                        frequencies: [{ key: 'king', occurrences: 2 }] } }

        run_test!
      end

      response 422, 'frequency total outside the exact JSON integer range' do
        let(:source) { user.sources.create!(title: 'Dictionary') }
        let!(:card) { source.terms.create!(phrase: 'King', priority: TextImportFrequencies::MAX_SAFE_INTEGER) }
        let(:input) { { source_id: source.id, frequencies: [{ key: 'king', occurrences: 2 }] } }

        run_test! do
          expect(card.reload.priority).to eq(TextImportFrequencies::MAX_SAFE_INTEGER)
        end
      end
    end
  end
end
