# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'api/v1/text_imports', type: :request do
  let(:user) { create(:user) }

  before { sign_in(user) }

  path '/api/v1/text_imports' do
    post 'Save the selected words' do
      tags 'Sources'
      consumes 'application/json'
      description 'Send aggregate word counts produced locally from valid TXT, SRT, VTT or pasted text. ' \
                  'Provide either source_id for an owned Source or source attributes for a new Source. ' \
                  'Counts are added to the priority of each submitted word.'
      parameter name: :input, in: :body, schema: {
        type: :object,
        additionalProperties: false,
        properties: {
          source_id: { type: :integer, format: :int64, minimum: 1 },
          source: {
            type: :object,
            additionalProperties: false,
            properties: { title: { type: :string } },
            required: ['title']
          },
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
        required: ['frequencies'],
        oneOf: [{ required: ['source_id'] }, { required: ['source'] }]
      }

      response 200, 'saved source returned' do
        schema type: :object, required: %w[id title terms_count], properties: {
          id: { type: :integer }, title: { type: :string }, terms_count: { type: :integer }
        }
        let(:input) { { source: { title: 'New dictionary' }, frequencies: [{ key: 'king', occurrences: 2 }] } }

        run_test! do
          expect(json_response).to include(title: 'New dictionary', terms_count: 1)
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

      response 422, 'invalid new Source or a frequency total outside the exact JSON integer range' do
        let(:input) { { source: { title: '' }, frequencies: [{ key: 'king', occurrences: 2 }] } }

        run_test!
      end
    end
  end
end
