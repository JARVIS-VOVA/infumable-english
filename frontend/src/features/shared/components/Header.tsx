import { Link, useLocation } from 'react-router-dom'
import { BarChart3, BookOpen, FolderOpen, Globe, Home, LogIn, LogOut, Settings, UserPlus } from 'lucide-react'
import toast from 'react-hot-toast'
import { useLogout } from 'src/features/auth/api/logout'
import { useUser } from 'src/features/auth/api/getUser'
import ROUTES from 'src/constants/routes'

const MEMBER_LINKS = [
  { path: ROUTES.root, label: 'Overview', icon: Home },
  { path: ROUTES.terms, label: 'Dictionary', mobileLabel: 'Words', icon: BookOpen },
  { path: ROUTES.dashboard, label: 'Progress', mobileLabel: 'Progress', icon: BarChart3 },
  { path: ROUTES.mySources, label: 'My sources', mobileLabel: 'Sources', icon: FolderOpen },
  { path: ROUTES.publicSources, label: 'Public sources', mobileLabel: 'Explore', icon: Globe },
]
const GUEST_LINKS = [
  { path: ROUTES.root, label: 'Overview', icon: Home },
  { path: ROUTES.signIn, label: 'Sign in', icon: LogIn },
  { path: ROUTES.signUp, label: 'Create account', icon: UserPlus },
]

const navigationLinkClass = (active: boolean) =>
  `flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-0.5 py-2 text-center text-[10px] font-semibold transition-colors [overflow-wrap:anywhere] md:flex-row md:justify-start md:gap-3 md:px-3 md:py-3 md:text-left md:text-sm ${active
    ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white'}`

export const Header = () => {
  const { pathname } = useLocation()
  const { data: user } = useUser()
  const logoutMutation = useLogout()
  const links = user ? MEMBER_LINKS : GUEST_LINKS
  const isActive = (path: string) => path === ROUTES.mySources
    ? pathname.startsWith('/sources') && !pathname.startsWith(ROUTES.publicSources)
    : pathname === path

  return (
    <nav aria-label="Main navigation" className="app-navigation z-50 border-b border-slate-200 bg-white dark:border-white/10 dark:bg-[#111115] md:fixed md:inset-y-0 md:left-0 md:w-[calc(16rem+env(safe-area-inset-left))] md:overflow-y-auto md:border-b-0 md:border-r md:pt-[env(safe-area-inset-top)] md:pb-[env(safe-area-inset-bottom)] md:pl-[env(safe-area-inset-left)]">
      <div className="flex gap-1 px-1 py-2 md:min-h-full md:flex-col md:p-5">
        <Link to="/" aria-label="Infumable English home" className="hidden md:flex items-center gap-3 rounded-xl mb-10">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-lg font-black italic text-white">IE</span>
          <span className="text-lg font-black italic uppercase leading-tight tracking-tight text-slate-900 dark:text-white">
            Infumable<br /><span className="text-primary-600 dark:text-primary-400">English</span>
          </span>
        </Link>

        <div className="flex min-w-0 flex-1 gap-1 md:flex-col">
          {links.map(({ path, label, icon: Icon, ...link }) => (
            <Link
              key={path}
              to={path}
              aria-label={label}
              aria-current={isActive(path) ? 'page' : undefined}
              className={`${navigationLinkClass(isActive(path))} flex-1 md:flex-none`}
            >
              <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
              <span className="max-w-full md:hidden">{'mobileLabel' in link ? link.mobileLabel : label}</span>
              <span className="hidden md:inline">{label}</span>
            </Link>
          ))}
        </div>

        {user && (
          <div className="flex gap-1 md:flex-col md:gap-3 md:border-t md:border-slate-200 md:pt-4 dark:md:border-white/10">
            <div className="hidden min-w-0 px-3 md:block">
              <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{user.username}</p>
              <p className="truncate text-xs text-slate-600 dark:text-slate-400" title={user.email}>{user.email}</p>
            </div>
            <Link
              to={ROUTES.settings}
              aria-current={isActive(ROUTES.settings) ? 'page' : undefined}
              className={`${navigationLinkClass(isActive(ROUTES.settings))} w-14 md:w-full`}
            >
              <Settings aria-hidden="true" className="h-5 w-5 shrink-0" />
              <span>Settings</span>
            </Link>
            <button
              type="button"
              disabled={logoutMutation.isPending}
              aria-label="Sign out"
              onClick={() => logoutMutation.mutate(user.id, { onError: () => toast.error('Could not sign out. Please try again.') })}
              className="flex min-h-12 w-14 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold text-red-700 enabled:hover:bg-red-50 disabled:opacity-50 md:w-full md:flex-row md:justify-start md:gap-3 md:px-3 md:text-sm dark:text-red-400 dark:enabled:hover:bg-red-950/20"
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
