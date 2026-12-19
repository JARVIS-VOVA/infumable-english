# frozen_string_literal: true

class TermsQuery
  def initialize(current_user:, options: {})
    @current_user = current_user
    @options = options
  end

  def call
    terms = @current_user.terms
    terms = terms.where(sources: { user_id: @options[:user_id] }) if @options[:user_id].present?
    terms = terms.where(source_id: @options[:source_id]) if @options[:source_id].present?
    if @options.key?(:learnt)
      terms = terms.with_learnt_status(ActiveModel::Type::Boolean.new.cast(@options[:learnt]))
    end
    search = @options[:search].to_s.strip
    terms = terms.matching_search(search) if search.present?
    terms.in_review_order
  end
end
