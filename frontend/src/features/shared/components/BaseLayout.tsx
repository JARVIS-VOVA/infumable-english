import React from 'react'
import { Header } from './Header'
import { Footer } from './Footer'
import { Loader } from './Loader'

type BaseLayoutProps = {
  children: React.ReactNode;
  title?: string;
  isLoading?: boolean;
};

export const BaseLayout: React.FC<BaseLayoutProps> = ({ children, isLoading, title }) => {
  return (
    <div className="flex min-h-dvh flex-col bg-slate-50 pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] dark:bg-[#0a0a0c]">
      <a
        href="#main-content"
        onClick={(event) => {
          event.preventDefault()
          document.getElementById('main-content')?.focus()
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-[calc(0.75rem+env(safe-area-inset-top))] focus:left-[calc(0.75rem+env(safe-area-inset-left))] focus:z-[100] focus:rounded-xl focus:bg-primary-700 focus:px-4 focus:py-3 focus:text-white"
      >
        Skip to content
      </a>
      <Loader isLoading={isLoading} />
      <Header />

      <div className="flex min-w-0 flex-1 flex-col pb-[var(--app-bottom-spacing)] md:pl-64">
        <main id="main-content" tabIndex={-1} aria-busy={isLoading || undefined} className="flex-1 min-w-0 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-12 [overflow-wrap:anywhere]">
          {title && (
            <div className="mb-6 md:mb-8">
              <h1 className="text-3xl md:text-4xl font-black italic uppercase tracking-tight text-slate-900 dark:text-white leading-tight [overflow-wrap:anywhere]">
                {title}
              </h1>
            </div>
          )}
          {children}
        </main>

        <Footer />
      </div>
    </div>
  )
}
