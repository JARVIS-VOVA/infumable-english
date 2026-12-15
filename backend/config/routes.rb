Rails.application.routes.draw do
  mount Rswag::Ui::Engine => '/api-docs'
  mount Rswag::Api::Engine => '/api-docs'

  get 'up', to: 'rails/health#show', as: :rails_health_check

  namespace :api do
    get '/healthz', to: 'healthz#show'

    namespace :v1 do
      resources :users, only: %w[index create show]
      resource :current_user, only: %w[show update]
      resource :sessions, only: %w[create show destroy] do
        post :refresh
      end
      delete 'user_sessions/others', to: 'user_sessions#destroy_others'
      resources :user_sessions, only: %i[index destroy]
      resources :ai_provider_keys, only: %w[index create update destroy]
      resources :push_subscriptions, only: %w[index create update destroy] do
        collection do
          get :vapid_public_key
          post :reconcile_browser_owner
          post :test
        end
      end
      resources :push_notification_deliveries, only: %w[index]
      post 'push_reviews/answered', to: 'push_reviews#answered'
      post 'push_reviews/dismissed', to: 'push_reviews#dismissed'
      post 'push_reviews/:presentation_id/answer', to: 'push_reviews#create'
      delete :push_subscriptions, to: 'push_subscriptions#destroy'
      resources :terms, only: %w[index create show update destroy] do
        post :mark_learnt, on: :member
        get :practice, on: :collection
      end
      resources :text_imports, only: :create
      resources :sources, only: %w[index create show update destroy] do
        collection do
          get :public, action: :public_index
        end
        member do
          get :terms
          post :translate, to: 'source_translations#create'
          get :translation_cost_estimate, to: 'source_translations#estimate'
          post :practice, to: 'recall#practice'
          post 'terms/:term_id/recall', to: 'recall#answer'
          post :reset_progress, to: 'recall#reset'
          get :duplicates, to: 'source_duplicates#index'
          post 'duplicates/merge', to: 'source_duplicates#merge'
          delete 'duplicates/:term_id', to: 'source_duplicates#destroy', as: :duplicate_term
          post :clone
        end
      end
    end
  end
end
