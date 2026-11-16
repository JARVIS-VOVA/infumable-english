# frozen_string_literal: true

class TermsQuery
  def initialize(current_user:, options: {})
    @current_user = current_user
    @options = options
  end

  def call
    terms = @current_user.terms
    terms = terms.where(user_id: @options[:user_id]) if @options[:user_id].present?
    terms = terms.where(source_id: @options[:source_id]) if @options[:source_id].present?
    terms = terms.where(learnt: @options[:learnt]) if @options.key?(:learnt)
    terms.order(priority: :desc, created_at: :desc, id: :desc)
  end
end
