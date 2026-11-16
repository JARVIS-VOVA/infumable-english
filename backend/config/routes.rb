Rails.application.routes.draw do
  mount Rswag::Ui::Engine => '/api-docs'
  mount Rswag::Api::Engine => '/api-docs'

  devise_for :users, skip: :all

  get 'up', to: 'rails/health#show', as: :rails_health_check

  namespace :api do
    get '/healthz', to: 'healthz#show'

    namespace :v1 do
      resources :users, only: %w[index create show]
      resource :current_user, only: %w[show update]
      resource :sessions, only: %w[create show destroy]
      resources :push_subscriptions, only: %w[index create update destroy] do
        collection do
          get :vapid_public_key
          post :test
        end
      end
      resources :push_notification_deliveries, only: %w[index]
      delete :push_subscriptions, to: 'push_subscriptions#destroy'
      resources :terms, only: %w[index create show update destroy]
      resources :sources, only: %w[index create show update destroy] do
        collection do
          get :public, action: :public_index
        end
        member do
          post :clone
          post :analyze
        end
      end
    end
  end
end
