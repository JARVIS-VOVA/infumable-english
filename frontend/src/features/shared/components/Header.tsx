import { Link, useLocation } from 'react-router-dom'
import { BookOpen, FolderOpen, Globe, Home, LogIn, LogOut, Settings, UserPlus } from 'lucide-react'
import toast from 'react-hot-toast'
import { useLogout } from 'src/features/auth/api/logout'
import { useUser } from 'src/features/auth/api/getUser'
import ROUTES from 'src/constants/routes'

const MEMBER_LINKS = [
  { path: ROUTES.root, label: 'Overview', icon: Home },
  { path: ROUTES.terms, label: 'Dictionary', mobileLabel: 'Words', icon: BookOpen },
  { path: ROUTES.mySources, label: 'My sources', mobileLabel: 'Sources', icon: FolderOpen },
  { path: ROUTES.publicSources, label: 'Public sources', mobileLabel: 'Explore', icon: Globe },
  { path: ROUTES.settings, label: 'Settings', icon: Settings },
]
const GUEST_LINKS = [
  { path: ROUTES.root, label: 'Overview', icon: Home },
  { path: ROUTES.signIn, label: 'Sign in', icon: LogIn },
  { path: ROUTES.signUp, label: 'Create account', icon: UserPlus },
]

export const Header = () => {
  const { pathname } = useLocation()
  const { data: user } = useUser()
  const logoutMutation = useLogout()
  const links = user ? MEMBER_LINKS : GUEST_LINKS
  const isActive = (path: string) => path === ROUTES.mySources
    ? pathname.startsWith('/sources') && !pathname.startsWith(ROUTES.publicSources)
    : pathname === path

  return (
    <nav aria-label="Main navigation" className="fixed inset-x-0 bottom-0 z-50 border-t border-slate-200 bg-white dark:border-white/10 dark:bg-[#111115] sm:inset-x-auto sm:left-0 sm:top-0 sm:h-dvh sm:w-64 sm:border-t-0 sm:border-r">
      <div className="flex gap-1 px-1 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:h-full sm:flex-col sm:p-5">
        <Link to="/" aria-label="Infumable English home" className="hidden sm:flex items-center gap-3 rounded-xl mb-10">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-lg font-black italic text-white">IE</span>
          <span className="text-lg font-black italic uppercase leading-tight tracking-tight text-slate-900 dark:text-white">
            Infumable<br /><span className="text-primary-600 dark:text-primary-400">English</span>
          </span>
        </Link>

        <div className="flex min-w-0 flex-1 gap-1 sm:flex-col">
          {links.map(({ path, label, icon: Icon, ...link }) => (
            <Link
              key={path}
              to={path}
              aria-label={label}
              aria-current={isActive(path) ? 'page' : undefined}
              className={`flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold transition-colors sm:flex-none sm:flex-row sm:justify-start sm:gap-3 sm:px-3 sm:py-3 sm:text-sm ${isActive(path)
                ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white'}`}
            >
              <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
              <span className="sm:hidden">{'mobileLabel' in link ? link.mobileLabel : label}</span>
              <span className="hidden sm:inline">{label}</span>
            </Link>
          ))}
        </div>

        {user && (
          <div className="flex sm:mt-auto sm:flex-col sm:gap-3 sm:border-t sm:border-slate-200 sm:pt-4 dark:sm:border-white/10">
            <div className="hidden min-w-0 px-3 sm:block">
              <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{user.username}</p>
              <p className="truncate text-xs text-slate-600 dark:text-slate-400" title={user.email}>{user.email}</p>
            </div>
            <button
              type="button"
              disabled={logoutMutation.isPending}
              aria-label="Sign out"
              onClick={() => logoutMutation.mutate(undefined, { onError: () => toast.error('Could not sign out. Please try again.') })}
              className="flex min-h-12 w-14 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold text-red-700 enabled:hover:bg-red-50 disabled:opacity-50 sm:w-full sm:flex-row sm:justify-start sm:gap-3 sm:px-3 sm:text-sm dark:text-red-400 dark:enabled:hover:bg-red-950/20"
            >
              <LogOut aria-hidden="true" className="h-5 w-5" />
              <span>{logoutMutation.isPending ? 'Signing out…' : 'Sign out'}</span>
            </button>
          </div>
        )}
      </div>
    </nav>
  )
}
