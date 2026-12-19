# frozen_string_literal: true

require 'swagger_helper'

# rubocop:disable RSpec/MultipleMemoizedHelpers
RSpec.describe 'api/v1/terms', type: :request do
  let(:current_user) { create(:user) }
  let(:source) { Source.create!(user: current_user, title: 'My source') }

  before { sign_in current_user }

  path '/api/v1/terms' do
    get '#index' do
      tags 'Terms'
      produces 'application/json'
      parameter name: :user_id, in: :query, type: :integer, required: false
      parameter name: :source_id, in: :query, type: :integer, required: false
      parameter name: :learnt, in: :query, schema: { type: :boolean }, required: false
      parameter name: :search, in: :query, type: :string, required: false
      parameter name: :page, in: :query, type: :integer, required: false
      parameter name: :per_page, in: :query, type: :integer, required: false

      response 200, 'terms list returned' do
        let!(:term) { source.terms.create!(phrase: 'hola', meaning: 'hello') }

        run_test! do |response|
          expect(json_response[:data].map { |item| item[:id] }).to include(term.id)
        end
      end

      response 200, 'terms list filtered by source and learnt with custom per_page' do
        let(:user_id) { current_user.id }
        let(:source_id) { source.id }
        let(:learnt) { false }
        let(:per_page) { 1 }
        let!(:matching_term) { source.terms.create!(phrase: 'hola', meaning: 'hello') }
        let!(:filtered_out_term) { source.terms.create!(phrase: 'adios', meaning: 'bye', learnt_at: 1.day.ago) }

        run_test! do |response|
          ids = json_response[:data].map { |item| item[:id] }

          expect(ids).to include(matching_term.id)
          expect(ids).not_to include(filtered_out_term.id)
          expect(json_response[:meta][:per_page]).to eq(1)
        end
      end

      response 200, 'terms list filters by search across phrase and meaning case-insensitively' do
        let(:search) { 'hOlA' }
        let!(:phrase_match) { source.terms.create!(phrase: 'Hola mundo', meaning: 'hello') }
        let!(:meaning_match) { source.terms.create!(phrase: 'saludo', meaning: 'HOLA amigo') }
        let!(:filtered_out_term) { source.terms.create!(phrase: 'adios', meaning: 'bye') }

        run_test! do |response|
          ids = json_response[:data].map { |item| item[:id] }

          expect(ids).to include(phrase_match.id, meaning_match.id)
          expect(ids).not_to include(filtered_out_term.id)
        end
      end

      response 200, 'terms list filters by search within a source' do
        let(:source_id) { source.id }
        let(:search) { 'hola' }
        let!(:matching_term) { source.terms.create!(phrase: 'hola', meaning: 'hello') }
        let!(:other_source_term) do
          second_source = Source.create!(user: current_user, title: 'Second source')
          second_source.terms.create!(phrase: 'hola', meaning: 'hello')
        end

        run_test! do |response|
          expect(json_response[:data].map { |item| item[:id] }).to contain_exactly(matching_term.id)
          expect(json_response[:data].map { |item| item[:id] }).not_to include(other_source_term.id)
        end
      end

      response 200, 'terms list treats wildcard characters in search literally' do
        let(:search) { '100%_' }
        let!(:matching_term) { source.terms.create!(phrase: '100%_done', meaning: 'complete') }
        let!(:filtered_out_term) { source.terms.create!(phrase: '1000 done', meaning: 'complete') }

        run_test! do |response|
          ids = json_response[:data].map { |item| item[:id] }

          expect(ids).to include(matching_term.id)
          expect(ids).not_to include(filtered_out_term.id)
        end
      end

      response 200, 'terms list returns no matches for an unmatched search' do
        let(:search) { 'missing' }
        let!(:term) { source.terms.create!(phrase: 'hola', meaning: 'hello') }

        run_test! do |response|
          expect(json_response[:data]).to be_empty
          expect(json_response[:meta][:total_count]).to eq(0)
        end
      end

      response 200, 'terms list ignores blank search' do
        let(:search) { '   ' }
        let!(:term) { source.terms.create!(phrase: 'hola', meaning: 'hello') }

        run_test! do |response|
          expect(json_response[:data].map { |item| item[:id] }).to include(term.id)
        end
      end

      response 200, 'terms list returns last page when requested page is out of range' do
        let(:page) { 999 }
        let!(:term) { source.terms.create!(phrase: 'hola', meaning: 'hello') }

        run_test! do |_response|
          expect(json_response[:data].map { |item| item[:id] }).to include(term.id)
          expect(json_response[:meta][:current_page]).to eq(json_response[:meta][:total_pages])
          expect(json_response[:meta][:current_page]).to eq(1)
        end
      end
    end

    post '#create' do
      tags 'Terms'
      consumes 'application/json'
      parameter name: :term, in: :body, schema: {
        type: :object,
        properties: {
          term: {
            type: :object,
            properties: {
              phrase: { type: :string, nullable: true },
              meaning: { type: :string, nullable: true },
              source_id: { type: :integer }
            },
            required: ['source_id']
          },
          terms: {
            type: :array,
            items: {
              type: :object,
              properties: {
                phrase: { type: :string, nullable: true },
                meaning: { type: :string, nullable: true },
                source_id: { type: :integer, minimum: 1, description: 'Required for rows with content' },
                row_number: { type: :integer, minimum: 1, description: 'Physical Excel row number for validation errors' }
              }
            }
          }
        },
        oneOf: [
          { required: ['term'] },
          { required: ['terms'] }
        ]
      }

      response 201, 'term created' do
        let(:term) { { term: { phrase: 'take off', meaning: 'злітати', source_id: source.id } } }

        run_test! do |_response|
          expect(source.terms.pluck(:phrase)).to eq(['Take off'])
        end
      end

      response 201, 'returns new cards and existing cards filled from the batch. Skipped rows are omitted.' do
        let(:term) do
          {
            terms: [
              { phrase: '  hello  ', meaning: '  hola  ', source_id: source.id },
              { phrase: '   ', meaning: '   ', source_id: source.id }
            ]
          }
        end

        run_test! do |response|
          created_phrase = json_response.first[:phrase]
          created_meaning = json_response.first[:meaning]

          expect(json_response.size).to eq(1)
          expect(created_phrase).to eq('Hello')
          expect(created_meaning).to eq('hola')
        end
      end

      response 422, 'batch is malformed, empty, or has a row missing a word in column A' do
        let(:term) do
          {
            terms: [
              { phrase: ' ', meaning: ' ', source_id: source.id }
            ]
          }
        end

        run_test! do |response|
          expect(json_response[:errors]).to include('At least one non-empty row is required')
        end
      end

      response 403, 'source does not belong to current user' do
        let(:other_source) { Source.create!(user: create(:user), title: 'Other source') }
        let(:term) { { term: { phrase: 'amigo', source_id: other_source.id } } }

        run_test!
      end
    end
  end

  path '/api/v1/terms/{id}' do
    parameter name: :id, in: :path, type: :integer

    get '#show' do
      tags 'Terms'
      produces 'application/json'

      response 200, 'term found' do
        let(:existing_term) { source.terms.create!(phrase: 'hola') }
        let(:id) { existing_term.id }

        run_test!
      end

      response 404, 'term belongs to another user' do
        let(:other_user) { create(:user) }
        let(:other_source) { Source.create!(user: other_user, title: 'Other source') }
        let(:existing_term) { other_source.terms.create!(phrase: 'ciao') }
        let(:id) { existing_term.id }

        run_test!
      end
    end

    patch '#update' do
      tags 'Terms'
      consumes 'application/json'
      description 'Content edits reset learning progress. The last successful save is final.'
      parameter name: :term, in: :body, schema: {
        type: :object,
        properties: {
          term: {
            type: :object,
            properties: {
              phrase: { type: :string, nullable: true },
              meaning: { type: :string, nullable: true }
            }
          }
        },
        required: ['term']
      }

      response 202, 'term updated' do
        let(:existing_term) do
          source.terms.create!(phrase: 'hola', learnt_at: 1.day.ago)
        end
        let(:id) { existing_term.id }
        let(:term) { { term: { meaning: 'hello', learnt: true } } }

        run_test! do |_response|
          expect(existing_term.reload).to have_attributes(meaning: 'hello', learnt: false, learnt_at: nil)
          expect(json_response).to include(meaning: 'hello', learnt: false, learnt_at: nil)
        end
      end

      response 422, 'term update invalid' do
        let(:existing_term) { source.terms.create!(phrase: 'hola') }
        let(:id) { existing_term.id }
        let(:term) { { term: { phrase: '', meaning: '' } } }

        run_test! do |response|
          expect(json_response[:errors]).to include('Phrase or meaning must be present')
        end
      end
    end

    delete '#destroy' do
      tags 'Terms'

      response 200, 'term destroyed' do
        let(:existing_term) { source.terms.create!(phrase: 'hola') }
        let(:id) { existing_term.id }

        run_test! do
          expect(Term.where(id: id)).not_to exist
        end
      end
    end
  end
end
# rubocop:enable RSpec/MultipleMemoizedHelpers
