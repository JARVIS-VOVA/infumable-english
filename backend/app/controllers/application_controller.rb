# frozen_string_literal: true

class ApplicationController < ActionController::API
  include ActionController::Cookies
  include Paginatable

  before_action :verify_mutation_origin
  before_action :authenticate_user!
  after_action :record_account_activity

  rescue_from ActiveRecord::RecordNotFound, with: :not_found

  def self.access_cookie_name
    Rails.application.config.force_ssl ? '__Host-account_access' : 'account_access'
  end

  def self.refresh_cookie_name
    Rails.application.config.force_ssl ? '__Host-account_refresh' : 'account_refresh'
  end

  private

  def sign_in_account(user)
    previous = current_user_session || refresh_user_session(allow_expired: true)
    user_session, refresh = UserSession.start(user: user, user_agent: request.user_agent, previous: previous)
    write_account_cookies(user_session, refresh)
  end

  def current_user_session
    return @current_user_session if defined?(@current_user_session)

    claims = AccountAccessToken.read(cookies[self.class.access_cookie_name])
    @current_user_session = if claims
      @authentication_time = Time.current
      UserSession.active_at(@authentication_time).find_by(id: claims['sid'], user_id: claims['sub'])
    end
  end

  def current_user
    current_user_session&.user
  end

  def refresh_cookie
    AccountRefreshToken.read(cookies[self.class.refresh_cookie_name])
  end

  def refresh_user_session(refresh = refresh_cookie, allow_expired: false)
    return unless refresh

    id, token = refresh
    scope = allow_expired ? UserSession.unrevoked : UserSession.active_at(Time.current)
    user_session = scope.find_by(id: id)
    user_session if user_session&.refresh_token_matches?(token)
  end

  def write_account_cookies(user_session, refresh)
    now = Time.current
    cookies[self.class.access_cookie_name] = cookie_options.merge(value: AccountAccessToken.issue(user_session, now: now),
                                                                 expires: now + AccountAccessToken::LIFETIME)
    # NOTE: Activity can extend the database deadline within the lifetime of the latest access token.
    expires = now + UserSession::INACTIVITY_LIMIT + AccountAccessToken::LIFETIME
    cookies[self.class.refresh_cookie_name] = cookie_options.merge(value: "#{user_session.id}.#{refresh}", expires: expires)
  end

  def clear_account_cookies
    cookies.delete(self.class.access_cookie_name, cookie_options)
    cookies.delete(self.class.refresh_cookie_name, cookie_options)
  end

  def cookie_options
    secure = Rails.application.config.force_ssl
    { httponly: true, secure: secure, same_site: secure ? :none : :lax, path: secure ? '/' : '/api/v1' }
  end

  def record_account_activity
    return unless @current_user_session && response.successful? && account_activity_request?

    @current_user_session.record_activity(@authentication_time)
  end

  def account_activity_request?
    mode = request.headers['Sec-Fetch-Mode']
    destination = request.headers['Sec-Fetch-Dest']
    return false if %w[navigate no-cors].include?(mode) || (destination.present? && destination != 'empty')

    origin = request.origin || referer_origin
    return trusted_origin?(origin) if origin
    return true if request.headers['Sec-Fetch-Site'] == 'same-origin'

    !safe_request? && originless_api_request?
  end

  def verify_mutation_origin
    return if safe_request?

    origin = request.origin
    return if origin.nil? && originless_api_request?

    origin = referer_origin if origin.nil?
    head :forbidden unless trusted_origin?(origin)
  end

  def safe_request?
    request.get? || request.head? || request.options?
  end

  def trusted_origin?(origin)
    origin.present? && origin != 'null' && [request.base_url, Rails.application.credentials.dig(:frontend_url)].include?(origin)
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
    head :unauthorized unless current_user_session
  end

  def not_found
    head :not_found
  end
end
