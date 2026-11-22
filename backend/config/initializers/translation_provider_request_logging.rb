require Rails.root.join('lib/translation_provider_request_logging')

ActionDispatch::Request.prepend(TranslationProviderRequestLogging::FilteredRequest)
Rails.application.config.middleware.insert_before Rails::Rack::Logger, TranslationProviderRequestLogging
Rails.application.config.middleware.insert_after ActionDispatch::DebugExceptions, TranslationProviderRequestLogging::SafeErrors
