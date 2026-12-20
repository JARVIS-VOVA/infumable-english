import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import React, { Suspense } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { SESSION_READ_TIMEOUT_MS, useUser } from 'src/features/auth/api/getUser'
import { useReconcilePushBrowserOwner } from 'src/features/notifications/hooks/useReconcilePushBrowserOwner'
import { Loader } from 'src/features/shared/components/Loader'
import { ScrollToTop } from 'src/features/shared/components/ScrollToTop'
import { RequestState } from 'src/features/shared/components/RequestState'
import { useOnline } from 'src/lib/connection'
import { getReturnPath } from 'src/lib/returnPath'
import { watchBrowserAccountScope } from 'src/lib/accountScope'

// Lazy load pages
import { ErrorBoundary } from 'react-error-boundary'

const SignInPage = React.lazy(() => import('src/features/auth/components/SignInPage'))
const SignUpPage = React.lazy(() => import('src/features/auth/components/SignUpPage'))
const TermsPage = React.lazy(() => import('src/features/terms/components/TermsPage'))
const DashboardPage = React.lazy(() => import('src/features/dashboard/components/DashboardPage'))
const SourcesPage = React.lazy(() => import('src/features/sources/components/SourcesPage'))
const MySourcesPage = React.lazy(() => import('src/features/sources/components/MySourcesPage'))
const PublicSourcesPage = React.lazy(() => import('src/features/sources/components/PublicSourcesPage'))
const SourceView = React.lazy(() => import('src/features/sources/components/SourceView'))
const PracticePage = React.lazy(() => import('src/features/sources/components/PracticePage'))
const WelcomePage = React.lazy(() => import('src/features/welcome/components/WelcomePage'))
const SettingsPage = React.lazy(() => import('src/features/settings/components/SettingsPage'))
const PolicyPage = React.lazy(() => import('src/features/policy/components/PolicyPage'))

const ErrorFallback = () => (
  <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0a0a0c] p-4 text-center">
    <div className="glass-card p-12 rounded-3xl max-w-md space-y-6">
      <div className="w-20 h-20 bg-red-500/10 text-red-500 rounded-3xl flex items-center justify-center mx-auto animate-pulse">
        <svg xmlns="http://www.w3.org/2000/svg" className="h-10 w-10" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
        </svg>
      </div>
      <h2 className="text-3xl font-bold text-slate-900 dark:text-white">Something went wrong</h2>
      <p className="text-slate-600 dark:text-slate-300">Reload the page to try again.</p>
      <button
        onClick={() => window.location.reload()}
        className="w-full py-4 bg-primary-500 hover:bg-primary-600 text-white font-black italic uppercase tracking-widest rounded-2xl transition-all shadow-xl shadow-primary-500/20 active:scale-95"
      >
        Reload page
      </button>
    </div>
  </div>
)

const AppRoutes = () => {
  const { data: user, isPending, error, refetch, isFetching } = useUser(SESSION_READ_TIMEOUT_MS)
  const location = useLocation()
  const isAuthenticated = !!user
  useReconcilePushBrowserOwner(user?.id)

  if (isPending) {
    return <div className="min-h-screen grid place-items-center p-6"><RequestState title="Loading your account…" /></div>
  }

  if (error && user === undefined) {
    return <div className="min-h-screen grid place-items-center p-6"><RequestState isError title="Could not check your session" message="Try again to continue." action="Try again" onAction={() => { void refetch() }} isLoading={isFetching} /></div>
  }

  return (
    <ErrorBoundary key={user?.id ?? 'guest'} FallbackComponent={ErrorFallback}>
      <ScrollToTop />
      <Suspense fallback={<Loader isLoading={true} />}>
        <Routes>
          {/* Public Routes */}
          {!isAuthenticated && (
            <>
              <Route path="/login" element={<SignInPage />} />
              <Route path="/signup" element={<SignUpPage />} />
              <Route path="/policy" element={<PolicyPage />} />
              <Route path="/" element={<WelcomePage />} />
              <Route path="*" element={<Navigate to="/login" state={{ from: location.pathname + location.search }} replace />} />
            </>
          )}

          {/* Private Routes */}
          {isAuthenticated && (
            <>
              <Route path="/terms" element={<TermsPage />} />
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/sources" element={<SourcesPage />} />
              <Route path="/sources/my" element={<MySourcesPage />} />
              <Route path="/sources/public" element={<PublicSourcesPage />} />
              <Route path="/sources/:id" element={<SourceView />} />
              <Route path="/sources/:id/practice" element={<PracticePage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/policy" element={<PolicyPage />} />
              <Route path="/" element={<WelcomePage />} />
              <Route path="/login" element={<Navigate to={getReturnPath(location.state, location.search)} replace />} />
              <Route path="/signup" element={<Navigate to={getReturnPath(location.state)} replace />} />
              <Route path="*" element={<Navigate to="/terms" replace />} />
            </>
          )}
        </Routes>
      </Suspense>
    </ErrorBoundary>
  )
}

const focusOfflineState = (node: HTMLElement | null) => { node?.focus() }

type ReconnectProps = { retryConnection: () => void }

const OfflineState = ({ retryConnection }: ReconnectProps) => {
  const [triedAgain, setTriedAgain] = React.useState(false)
  return (
    <main ref={focusOfflineState} tabIndex={-1} className="fixed inset-0 z-[10000] overflow-y-auto bg-slate-50 dark:bg-[#0a0a0c]">
      <div className="grid min-h-full place-items-center p-6">
        <RequestState
          isError
          title="No internet connection"
          message={triedAgain
            ? 'Still offline. Check your connection before trying again.'
            : 'Reconnect to continue. If you were saving, check whether your changes went through.'}
          action="Try again"
          onAction={() => {
            if (navigator.onLine) retryConnection()
            else setTriedAgain(true)
          }}
        />
      </div>
    </main>
  )
}

const App = ({ retryConnection = () => window.location.reload() }: Partial<ReconnectProps>) => {
  const online = useOnline()
  const queryClient = useQueryClient()
  const [sessionChanged, setSessionChanged] = React.useState(false)
  React.useEffect(() => watchBrowserAccountScope(() => {
    setSessionChanged(true)
    queryClient.clear()
    window.location.reload()
  }), [queryClient])

  if (sessionChanged) {
    return <main className="min-h-screen grid place-items-center p-6"><RequestState title="Checking your session…" /></main>
  }

  return online ? <AppRoutes /> : <OfflineState retryConnection={retryConnection} />
}

export default App
