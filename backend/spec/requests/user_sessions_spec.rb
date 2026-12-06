# frozen_string_literal: true

RSpec.describe 'User sessions', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:owner) { create(:user) }
  let(:refresh_cookie) { ApplicationController.refresh_cookie_name }
  let(:access_cookie) { ApplicationController.access_cookie_name }

  it 'uses the same response for unknown email and an incorrect password', :aggregate_failures do
    post '/api/v1/sessions', params: { session: { email: 'missing@example.com', password: 'wrong' } }, as: :json
    rejection = response.body
    expect(response).to have_http_status(:unprocessable_content)

    post '/api/v1/sessions', params: { session: { email: owner.email, password: 'wrong' } }, as: :json
    expect(response).to have_http_status(:unprocessable_content)
    expect(response.body).to eq(rejection)
    expect(owner.user_sessions).to be_empty
  end

  it 'keeps session secrets in host-only HttpOnly cookies and stores only the refresh digest', :aggregate_failures do
    sign_in(owner)
    user_session = owner.user_sessions.sole
    headers = Array(response.headers['Set-Cookie'])

    expect(headers.size).to eq(2)
    [access_cookie, refresh_cookie].each do |name|
      header = headers.find { |value| value.start_with?("#{name}=") }
      expect(header).to include('httponly', 'samesite=lax', 'path=/api/v1')
      expect(header).not_to include('domain=')
    end
    expect(AccountAccessToken.read(cookies[access_cookie])).to include('sub' => owner.id.to_s, 'sid' => user_session.id.to_s)
    expect(user_session.refresh_token_digest).to eq(Digest::SHA256.hexdigest(cookies[refresh_cookie].split('.').last))
  end

  it 'uses Secure cookies for the configured HTTPS frontend', :aggregate_failures do
    allow(Rails.application.config).to receive(:force_ssl).and_return(true)
    https!
    sign_in(owner)

    headers = Array(response.headers['Set-Cookie'])
    expect(headers.size).to eq(2)
    headers.each do |header|
      expect(header).to start_with('__Host-account_')
      expect(header).to include('secure', 'httponly', 'samesite=none', 'path=/')
      expect(header).not_to include('domain=')
    end
  end

  context 'when several tabs refresh concurrently' do
    self.use_transactional_tests = false

    after { owner.destroy! }

    it 'accepts the same refresh cookie from five tabs', :aggregate_failures do
      sign_in(owner)
      user_session = owner.user_sessions.sole
      original_cookie = cookies[refresh_cookie]
      ready = Queue.new
      start = Queue.new
      browsers = Array.new(5) { open_session }
      tabs = browsers.map do |browser|
        Thread.new do
          ready << true
          start.pop
          refresh_browser(browser, token: original_cookie)
        end
      end

      Timeout.timeout(10) do
        tabs.size.times { ready.pop }
        tabs.size.times { start << true }
        tabs.each(&:value)
      end

      expect(browsers.map { |browser| browser.response.status }).to all(eq(204))
      expect(browsers.map { |browser| browser.cookies[refresh_cookie] }).to all(eq(original_cookie))
      expect(user_session.reload.refresh_token_digest).to eq(Digest::SHA256.hexdigest(original_cookie.split('.').last))
    ensure
      tabs&.each(&:kill)
    end
  end

  it 'recovers from a lost refresh response without changing the secret or the inactivity deadline', :aggregate_failures do
    sign_in(owner)
    user_session = owner.user_sessions.sole
    original_cookie = cookies[refresh_cookie]
    original_digest = user_session.refresh_token_digest
    original_activity = user_session.last_active_at
    original_expiry = user_session.expires_at
    recovery_browser = open_session
    travel 16.minutes

    refresh_browser
    expect(response).to have_http_status(:no_content)
    expect(cookies[refresh_cookie]).to eq(original_cookie)

    travel 1.hour
    refresh_browser(recovery_browser, token: original_cookie)
    expect(recovery_browser.response).to have_http_status(:no_content)
    expect(recovery_browser.cookies[refresh_cookie]).to eq(original_cookie)
    expect(user_session.reload).to have_attributes(refresh_token_digest: original_digest, last_active_at: original_activity,
                                                  expires_at: original_expiry)
    recovery_browser.get '/api/v1/current_user', headers: { 'Sec-Fetch-Site' => 'same-origin' }
    expect(recovery_browser.response).to have_http_status(:ok)

    user_session.revoke!
    refresh_browser(recovery_browser, token: original_cookie)
    expect(recovery_browser.response).to have_http_status(:unauthorized)
    expect(recovery_browser.response.headers['Set-Cookie']).to be_nil
  end

  it 'rejects missing, malformed and mismatched refresh credentials', :aggregate_failures do
    sign_in(owner)
    user_session = owner.user_sessions.sole
    other_browser = login_another_browser(owner)
    other_secret = other_browser.cookies[refresh_cookie].split('.').last

    [nil, 'invalid', "#{user_session.id}.#{other_secret}"].each do |token|
      browser = open_session
      refresh_browser(browser, token: token)
      expect(browser.response).to have_http_status(:unauthorized)
      expect(browser.response.headers['Set-Cookie']).to be_nil
    end
  end

  it 'extends inactivity only for first-party and allowlisted browser API traffic', :aggregate_failures do
    https!
    sign_in(owner)
    user_session = owner.user_sessions.sole
    original_activity = user_session.last_active_at
    original_expiry = user_session.expires_at
    travel 1.minute

    [
      { 'Sec-Fetch-Site' => 'cross-site', 'Sec-Fetch-Mode' => 'navigate', 'Sec-Fetch-Dest' => 'document' },
      { 'Sec-Fetch-Site' => 'same-origin', 'Sec-Fetch-Mode' => 'no-cors', 'Sec-Fetch-Dest' => 'image' },
      { 'Sec-Fetch-Site' => 'cross-site', 'Sec-Fetch-Mode' => 'cors', 'Origin' => 'https://untrusted.example' },
      {}
    ].each do |headers|
      get '/api/v1/current_user', headers: headers
      expect(response).to have_http_status(:ok)
      expect(user_session.reload).to have_attributes(last_active_at: original_activity, expires_at: original_expiry)
    end

    get '/api/v1/current_user', headers: { 'Sec-Fetch-Site' => 'same-origin', 'Sec-Fetch-Mode' => 'cors' }
    expect(response).to have_http_status(:ok)
    expect(user_session.reload.last_active_at).to eq(Time.current)

    travel 1.minute
    frontend = Rails.application.credentials.dig(:frontend_url)
    get '/api/v1/current_user', headers: { 'Sec-Fetch-Site' => 'cross-site', 'Sec-Fetch-Mode' => 'cors',
                                          'Sec-Fetch-Dest' => 'empty', 'Origin' => frontend }
    expect(response).to have_http_status(:ok)
    expect(user_session.reload).to have_attributes(last_active_at: Time.current, expires_at: 30.days.from_now)
  end

  it 'rejects refresh from an untrusted origin without issuing cookies', :aggregate_failures do
    sign_in(owner)
    post '/api/v1/sessions/refresh', params: {}, headers: { 'Origin' => 'https://untrusted.example' }, as: :json
    expect(response).to have_http_status(:forbidden)
    expect(response.headers['Set-Cookie']).to be_nil
  end

  it 'lists active sessions with device details and cannot revoke another account session', :aggregate_failures do
    sign_in(owner)
    other_device = login_another_browser(owner)
    foreign_device = login_another_browser(create(:user))
    current, remote = owner.user_sessions.order(:id).to_a
    idle, = UserSession.start(user: owner, user_agent: nil)
    idle.update!(expires_at: 1.second.ago)

    get '/api/v1/user_sessions'
    expect(response).to have_http_status(:ok)
    rows = json_response.fetch(:data).index_by { |row| row[:id] }
    expect(rows.keys).to contain_exactly(current.id, remote.id)
    expect(rows[current.id]).to include(current: true, signed_in_at: be_present, last_active_at: be_present)
    expect(rows[remote.id]).to include(current: false, browser_name: 'Chrome', platform_name: 'Android')

    delete "/api/v1/user_sessions/#{UserSession.where.not(user_id: owner.id).sole.id}", as: :json
    expect(response).to have_http_status(:not_found)
    foreign_device.get '/api/v1/current_user'
    expect(foreign_device.response).to have_http_status(:ok)

    remote_push = create(:push_subscription, user: owner)
    current_push = create(:push_subscription, user: owner)
    delivery = push_delivery(remote_push)
    delete "/api/v1/user_sessions/#{remote.id}", as: :json
    expect(response).to have_http_status(:no_content)
    expect(remote_push.reload).to be_enabled
    expect(current_push.reload).to be_enabled
    expect(delivery.reload.metadata).not_to have_key('revoked')

    other_device.get '/api/v1/current_user'
    expect(other_device.response).to have_http_status(:unauthorized)
    refresh_browser(other_device)
    expect(other_device.response).to have_http_status(:unauthorized)
    get '/api/v1/current_user'
    expect(response).to have_http_status(:ok)
  end

  it 'rejects access when the account identifier does not match the signed session' do
    sign_in(owner)
    another = create(:user)
    sid = owner.user_sessions.sole.id
    mismatched = Struct.new(:id, :user_id).new(sid, another.id)
    browser = open_session
    headers = { 'Cookie' => "#{access_cookie}=#{AccountAccessToken.issue(mismatched)}" }

    browser.get '/api/v1/current_user', headers: headers
    expect(browser.response).to have_http_status(:unauthorized)
  end

  it 'revokes all other sessions and preserves the current session and push delivery', :aggregate_failures do
    sign_in(owner)
    another = login_another_browser(owner)
    current, remote = owner.user_sessions.order(:id).to_a
    idle, = UserSession.start(user: owner, user_agent: nil)
    idle.update!(expires_at: 1.second.ago)
    idle_push = create(:push_subscription, user: owner)
    delivery = push_delivery(idle_push)

    delete '/api/v1/user_sessions/others', params: { expected_user_id: owner.id }, as: :json
    expect(response).to have_http_status(:no_content)
    expect(current.reload.revoked_at).to be_nil
    expect(remote.reload.revoked_at).to be_present
    expect(idle.reload.revoked_at).to be_present
    expect(idle_push.reload).to be_enabled
    expect(delivery.reload.metadata).not_to have_key('revoked')
    expect(current.active_at?(Time.current)).to be(true)
    refresh_browser(another)
    expect(another.response).to have_http_status(:unauthorized)
  end

  it 'rejects a bulk sign-out requested from a stale account view', :aggregate_failures do
    sign_in(owner)
    login_another_browser(owner)
    previous_account = create(:user)

    delete '/api/v1/user_sessions/others', params: { expected_user_id: previous_account.id }, as: :json
    expect(response).to have_http_status(:conflict)
    expect(owner.user_sessions.unrevoked.count).to eq(2)
  end

  it 'revokes an access-expired login and disables only the proven browser subscription', :aggregate_failures do
    sign_in(owner)
    another = login_another_browser(owner)
    current, remote = owner.user_sessions.order(:id).to_a
    current_push = create(:push_subscription, user: owner)
    other_push = create(:push_subscription, user: owner)
    current_delivery = push_delivery(current_push)
    other_delivery = push_delivery(other_push)

    travel 16.minutes
    delete '/api/v1/sessions', params: push_logout_payload(current_push), as: :json
    expect(response).to have_http_status(:ok)
    expect(current.reload.revoked_at).to be_present
    expect(remote.reload.revoked_at).to be_nil
    expect(current_push.reload).not_to be_enabled
    expect(other_push.reload).to be_enabled
    expect(current_delivery.reload.metadata).to include('revoked' => true)
    expect(other_delivery.reload.metadata).not_to have_key('revoked')
    refresh_browser(another)
    expect(another.response).to have_http_status(:no_content)
  end

  it 'revokes a session past its inactivity deadline when the original browser explicitly signs out',
     :aggregate_failures do
    sign_in(owner)
    idle = owner.user_sessions.sole
    push = create(:push_subscription, user: owner)
    expires_at = idle.expires_at
    last_active_at = idle.last_active_at
    travel 30.days + 1.second

    refresh_browser
    expect(response).to have_http_status(:unauthorized)
    expect(push.reload).to be_enabled

    delete '/api/v1/sessions', params: push_logout_payload(push), as: :json
    expect(response).to have_http_status(:ok)
    expect(idle.reload).to have_attributes(expires_at: expires_at, last_active_at: last_active_at, revoked_at: Time.current)
    expect(push.reload).not_to be_enabled
    expect(cookies[refresh_cookie]).to be_blank
  end

  it 'disables just the proven subscription after browser cookies expire',
     :aggregate_failures do
    sign_in(owner)
    idle = owner.user_sessions.sole
    push = create(:push_subscription, user: owner)
    proof = push_logout_payload(push)
    another_endpoint = create(:push_subscription, user: owner)
    delivery = push_delivery(push)
    other_delivery = push_delivery(another_endpoint)
    travel 31.days
    other_browser = login_another_browser(owner)

    delete '/api/v1/sessions', as: :json
    expect(response).to have_http_status(:unauthorized)
    expect(request.cookies.values_at(access_cookie, refresh_cookie)).to all(be_blank)
    expect(push.reload).to be_enabled

    delete '/api/v1/sessions', params: proof, as: :json
    expect(response).to have_http_status(:ok)
    expect(response.headers['Set-Cookie']).to be_nil
    expect(idle.reload.revoked_at).to be_nil
    expect(push.reload).not_to be_enabled
    expect(delivery.reload.metadata).to include('revoked' => true)
    expect(another_endpoint.reload).to be_enabled
    expect(other_delivery.reload.metadata).not_to have_key('revoked')
    other_browser.get '/api/v1/current_user'
    expect(other_browser.response).to have_http_status(:ok)
  end

  it 'rejects cookie-less logout with mismatching proof, account or origin', :aggregate_failures do
    sign_in(owner)
    idle = owner.user_sessions.sole
    push = create(:push_subscription, user: owner)
    proof = push_logout_payload(push)
    old_account_id = create(:user).id
    travel 31.days

    invalid_proofs = [
      proof.deep_merge(subscription: { keys: { p256dh: 'wrong-key' } }),
      proof.deep_merge(subscription: { keys: { auth: 'wrong-key' } }),
      proof.merge(expected_user_id: old_account_id),
      proof.except(:expected_user_id)
    ]
    invalid_proofs.each do |payload|
      delete '/api/v1/sessions', params: payload, as: :json
      expect(response).to have_http_status(:unauthorized)
    end

    delete '/api/v1/sessions', params: proof, headers: { 'Origin' => 'https://untrusted.example' }, as: :json
    expect(response).to have_http_status(:forbidden)
    expect(idle.reload.revoked_at).to be_nil
    expect(push.reload).to be_enabled
  end

  it 'never authorizes a cookie-less logout of an active session with push proof', :aggregate_failures do
    sign_in(owner)
    active = owner.user_sessions.sole
    push = create(:push_subscription, user: owner)
    visitor = open_session

    visitor.delete '/api/v1/sessions', params: push_logout_payload(push), as: :json
    expect(visitor.response).to have_http_status(:ok)
    expect(active.reload.revoked_at).to be_nil
    expect(push.reload).not_to be_enabled
  end

  it 'logs out with missing, malformed, wrong-key or foreign proof while leaving all subscriptions enabled',
     :aggregate_failures do
    own_push = create(:push_subscription, user: owner)
    foreign_push = create(:push_subscription)
    payload = push_logout_payload(own_push)
    invalid_payloads = [
      { expected_user_id: owner.id },
      { expected_user_id: owner.id, subscription: [] },
      payload.deep_merge(subscription: { endpoint: "\0" }),
      payload.deep_merge(subscription: { keys: { auth: [] } }),
      payload.deep_merge(subscription: { keys: { auth: 'wrong-key' } }),
      push_logout_payload(foreign_push).merge(expected_user_id: owner.id)
    ]

    invalid_payloads.each do |invalid|
      sign_in(owner)
      session = owner.user_sessions.unrevoked.sole
      delete '/api/v1/sessions', params: invalid, as: :json
      expect(response).to have_http_status(:ok)
      expect(session.reload.revoked_at).to be_present
      expect(own_push.reload).to be_enabled
      expect(foreign_push.reload).to be_enabled
    end
  end

  it 'does not sign out a new account when a stale tab supplies the previous account ID', :aggregate_failures do
    sign_in(owner)
    current_account = create(:user)
    sign_in(current_account)

    delete '/api/v1/sessions', params: { expected_user_id: owner.id }, as: :json
    expect(response).to have_http_status(:conflict)
    expect(current_account.user_sessions.sole.revoked_at).to be_nil
  end

  def push_logout_payload(push)
    { expected_user_id: push.user_id, subscription: { endpoint: push.endpoint, keys: { p256dh: push.p256dh, auth: push.auth } } }
  end

  def push_delivery(push)
    push.push_notification_deliveries.create!(user: push.user, title: 'Review', body: 'Word', url: '/terms',
                                             notification_type: 'term_review', status: 'sent', sent_at: Time.current)
  end

  def refresh_browser(browser = self, token: nil)
    headers = token ? { 'Cookie' => "#{refresh_cookie}=#{token}" } : {}
    browser.post '/api/v1/sessions/refresh', params: {}, headers: headers, as: :json
  end

  def login_another_browser(user)
    open_session do |browser|
      payload = { session: { email: user.email, password: user.password } }
      browser.post '/api/v1/sessions', params: payload, headers: { 'User-Agent' => 'Android Chrome/131.0' }, as: :json
      expect(browser.response).to have_http_status(:ok)
    end
  end
end
