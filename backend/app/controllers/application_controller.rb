# frozen_string_literal: true

class ApplicationController < ActionController::API
  include Paginatable

  before_action :verify_mutation_origin
  before_action :authenticate_user!

  rescue_from ActiveRecord::RecordNotFound, with: :not_found

  private

  def sign_in_account(user)
    sign_in(:user, user)
    session[:push_review_signed_in_at] = Time.current.iso8601(6)
  end

  def verify_mutation_origin
    return if request.get? || request.head? || request.options?

    origin = request.origin
    return if origin.nil? && originless_api_request?

    origin = referer_origin if origin.nil?
    allowed_origins = [request.base_url, Rails.application.credentials.dig(:frontend_url)]
    head :forbidden unless origin.present? && origin != 'null' && allowed_origins.include?(origin)
  end

  def referer_origin
    uri = URI.parse(request.referer.to_s)
    uri.origin if uri.is_a?(URI::HTTP) && uri.host.present? && uri.userinfo.nil?
  rescue URI::InvalidURIError
    nil
  end

  def originless_api_request?
    return false if request.referer || request.headers.key?('Sec-Fetch-Site')

    # NOTE: Without source headers, require a request that browsers preflight cross-origin.
    request.media_type == 'application/json' || %w[PUT PATCH DELETE].include?(request.method)
  end

  def authenticate_user!
    head :unauthorized unless signed_in?
  end

  def not_found
    head :not_found
  end
end
