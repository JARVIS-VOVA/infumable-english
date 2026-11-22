# frozen_string_literal: true

class TranslationProviderRequestLogging
  PATH = '/api/v1/translation_provider_keys'
  PATH_PATTERN = %r{\A#{Regexp.escape(PATH)}(?:[/.]|\z)}
  LOG_PATH = 'translation_provider_request.log_path'

  module FilteredRequest
    def filtered_path
      get_header(LOG_PATH) || super
    end

    def filtered_parameters
      return {} if get_header(LOG_PATH)

      super
    end
  end

  class SafeErrors
    def initialize(app)
      @app = app
    end

    def call(env)
      return @app.call(env) unless env[LOG_PATH]

      protected_response(env)
    end

    private

    def protected_response(env)
      response = @app.call(env)
      return response unless response[1][ActionDispatch::Constants::X_CASCADE] == 'pass'

      # NOTE: Rails would turn this route miss into an exception containing the original path.
      body = response[2]
      body.close if body.respond_to?(:close)
      error_response(env, 404)
    rescue StandardError => error
      status = ActionDispatch::ExceptionWrapper.status_code_for_exception(error.class.name)
      if status >= 500
        env['action_dispatch.logger']&.error("Translation provider request failed with #{error.class.name} (#{status}).")
      end
      error_response(env, status)
    end

    def error_response(env, status)
      headers = { 'content-type' => 'application/json', 'cache-control' => 'no-store' }
      body = env['REQUEST_METHOD'] == 'HEAD' ? [] : [JSON.generate(errors: [Rack::Utils::HTTP_STATUS_CODES.fetch(status)])]
      [status, headers, body]
    end
  end

  def initialize(app)
    @app = app
  end

  def call(env)
    path = ActionDispatch::Journey::Router::Utils.normalize_path(env['PATH_INFO']&.b)
    if PATH_PATTERN.match?(path)
      # NOTE: An API key can appear in an unexpected field or in an unparsed query string.
      env[LOG_PATH] = PATH
      env['action_dispatch.parameter_filter'] = [/\A/]
    end
    @app.call(env)
  end
end
