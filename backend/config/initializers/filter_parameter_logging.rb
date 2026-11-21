Rails.application.config.filter_parameters += [
  :passw, :email, :secret, :token, :_key, :crypt, :salt, :certificate, :otp, :ssn, :cvv, :cvc,
  'subscription.keys', :endpoint, :snapshot, /\A(?:text|files)\z/
]
