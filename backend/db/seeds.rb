# frozen_string_literal: true

if Rails.env.development?
  # User
  user = User.create_with(username: 'Mary Poppins', password: 'password').find_or_create_by(email: 'user@example.com')

  # Source
  source = user.sources.create_with(
    title: 'My Source'
  ).find_or_create_by(title: 'My Source')

  # Terms
  source.terms.create_with(phrase: 'Laptop').find_or_create_by(meaning: 'Ноутбук')
  source.terms.create_with(phrase: 'App').find_or_create_by(meaning: 'Додаток')
  source.terms.create_with(phrase: 'Sofa').find_or_create_by(meaning: 'Ліжко')
  source.terms.create_with(phrase: 'Meat').find_or_create_by(meaning: 'Мясо') do |term|
    RecallRules.new(user).mark_learnt(term, at: Time.current)
  end

  p 'Success seed'
end
