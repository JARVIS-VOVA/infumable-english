# frozen_string_literal: true

class ParseSensitiveRequestParameters
  def initialize(app)
    @app = app
  end

  def call(env)
    request = ActionDispatch::Request.new(env)
    # NOTE: Rails logs unparsed JSON at debug level before its parameter filter can hide any secrets.
    request.logger.silence(Logger::INFO) { request.parameters }
  rescue ActionDispatch::Http::Parameters::ParseError, ActionController::BadRequest
    request.logger.debug('Error occurred while parsing sensitive request parameters.')
    [400, { 'content-type' => 'application/json', 'cache-control' => 'no-store' },
     ['{"errors":["Invalid request parameters."]}']]
  else
    @app.call(env)
  end
end
