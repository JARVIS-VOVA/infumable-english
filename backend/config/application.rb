require_relative 'boot'

require 'rails/all'

Bundler.require(*Rails.groups)

module Api
  class Application < Rails::Application
    config.load_defaults 8.0
    config.autoload_lib(ignore: %w[assets tasks])
    config.api_only = true
    config.action_mailer.perform_deliveries = false
    config.middleware.use Rack::TempfileReaper
    config.middleware.use ActionDispatch::Cookies
    config.solid_cache.connects_to = { database: { writing: :solid } }
    config.solid_queue.connects_to = { database: { writing: :solid } }
  end
end
