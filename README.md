# Infumable English
[![Backend CI](https://github.com/JARVIS-VOVA/infumable-english/actions/workflows/ci-backend.yml/badge.svg)](https://github.com/JARVIS-VOVA/infumable-english/actions/workflows/ci-backend.yml)
[![Frontend CI](https://github.com/JARVIS-VOVA/infumable-english/actions/workflows/ci-frontend.yml/badge.svg)](https://github.com/JARVIS-VOVA/infumable-english/actions/workflows/ci-frontend.yml)
[![codecov](https://codecov.io/gh/JARVIS-VOVA/infumable-english/branch/main/graph/badge.svg)](https://codecov.io/gh/JARVIS-VOVA/infumable-english)

Infumable English helps you collect vocabulary, organise it into sources, and practise with flashcards. It reminds you to review words regularly so they stay fresh in your memory.

🖥️ Live Demo - [https://infumable-english.vercel.app](https://infumable-english.vercel.app)

## Backend

```
  # Backend was created with command
  rails new . --force --database=postgresql --api

  # Create *.key
  # Ask someone for the keys
  echo -n 'key' >> backend/config/credentials/development.key
  echo -n 'key' >> backend/config/credentials/production.key
  echo -n 'key' >> backend/config/credentials/test.key

  # Setup DB && seeds
  rails db:create && rails db:migrate && rails db:seed

  # Testing, lintering and rswag
  rubocop && fasterer && brakeman && rspec spec && rails rswag

  # Swagger link
  http://localhost:3000/api-docs/index.html

  # Credentials
  EDITOR=vi bin/rails credentials:edit -e production
  Rails.application.credentials.dig(:db, :username)

  # Run Queue
  bundle exec rails solid_queue:start
  # or PGGSSENCMODE=disable bin/jobs start

  # Run rails server
  rails s
```

## Frontend
```
  # Frontend was created with command
  bun create vite infumable-english --template react-ts

  # Create frontend/.env
  cp frontend/.env.example frontend/.env

  # Testing, lintering and build
  bun lint && bun run build && bun run test

  # Run
  bun dev
```
