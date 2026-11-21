# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'api/v1/text_imports', type: :request do
  let(:user) { create(:user) }

  before { sign_in(user) }

  path '/api/v1/text_imports' do
    post 'Preview word frequencies' do
      tags 'Sources'
      consumes 'application/json'
      description 'Send aggregate word counts produced locally from valid TXT, SRT, VTT or pasted text. ' \
                  'Provide either source_id for an owned Source or source attributes for a new Source. ' \
                  'The draft omits candidates with Unicode characters the server has not classified. ' \
                  'The preview id is valid for one hour before confirmation.'
      parameter name: :input, in: :body, schema: {
        type: :object,
        additionalProperties: false,
        properties: {
          source_id: { type: :integer, format: :int64, minimum: 1 },
          source: {
            type: :object,
            additionalProperties: false,
            properties: { title: { type: :string }, is_public: { type: :boolean } },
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

      response 200, 'preview ready for review' do
        schema type: :object, required: %w[id words], properties: {
          id: { type: :string, format: :uuid },
          words: {
            type: :array,
            items: {
              type: :object,
              required: %w[key phrase existing added_occurrences total_occurrences],
              properties: { key: { type: :string }, phrase: { type: :string }, existing: { type: :boolean },
                            added_occurrences: { type: :integer }, total_occurrences: { type: :integer, format: :int64 } }
            }
          }
        }
        let(:input) { { source: { title: 'New dictionary' }, frequencies: [{ key: 'king', occurrences: 2 }] } }

        run_test! do
          expect(json_response).to include(id: be_present, words: [a_hash_including(key: 'king', total_occurrences: 2)])
        end
      end

      response 400, 'invalid JSON preview, destination, or no recognizable word keys' do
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

  path '/api/v1/text_imports/{id}/confirm' do
    parameter name: :id, in: :path, schema: { type: :string, format: :uuid }

    post 'Confirm a text import' do
      tags 'Sources'
      consumes 'application/json'
      description 'Add every previewed occurrence and only the selected cards. An empty selection saves frequencies alone. ' \
                  'Each preview id commits once. Retries return its Source, and a different preview adds its own counts.'
      parameter name: :selection, in: :body, schema: {
        type: :object,
        properties: { selected_keys: { type: :array, items: { type: :string } } },
        required: ['selected_keys']
      }

      response 200, 'saved source returned' do
        let(:id) do
          user.text_import_previews.create!(
            source_attributes: { title: 'New dictionary' }, inputs: { 'king' => 2 }
          ).id
        end
        let(:selection) { { selected_keys: ['king'] } }

        run_test! do
          expect(json_response).to include(title: 'New dictionary', terms_count: 1)
        end
      end

      response 422, 'invalid selected words or a frequency total outside the exact JSON integer range' do
        let(:id) do
          user.text_import_previews.create!(source_attributes: { title: 'New dictionary' }, inputs: { 'king' => 2 }).id
        end
        let(:selection) { { selected_keys: ['invalid'] } }

        run_test!
      end
    end
  end

  path '/api/v1/text_imports/{id}' do
    parameter name: :id, in: :path, schema: { type: :string, format: :uuid }

    delete 'Cancel an unconfirmed preview' do
      tags 'Sources'

      response 204, 'preview discarded' do
        let(:id) do
          user.text_import_previews.create!(
            source_attributes: { title: 'Discarded dictionary' }, inputs: { 'king' => 2 }
          ).id
        end

        run_test!
      end
    end
  end
end
