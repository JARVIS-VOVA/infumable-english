import React from 'react'
import { Link, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { BaseLayout } from 'src/features/shared/components/BaseLayout'
import { Button, Card } from 'src/features/shared/components/ui'
import { PaginationControls } from 'src/features/shared/components/PaginationControls'
import ROUTES from 'src/constants/routes'
import { useUser } from 'src/features/auth/api/getUser'
import { useCloneSource } from '../api/cloneSource'
import { usePublicSources } from '../api/getPublicSources'
import { RequestState } from 'src/features/shared/components/RequestState'

const PAGE_SIZE = 8

const PublicSourcesPage: React.FC = () => {
  const navigate = useNavigate()
  const { data: currentUser } = useUser()
  const [page, setPage] = React.useState(1)
  const { data, fetchStatus, isError, isSuccess, refetch } = usePublicSources({ page, perPage: PAGE_SIZE })
  const cloneMutation = useCloneSource()

  const handleClone = async (sourceId: number) => {
    try {
      const source = await cloneMutation.mutateAsync(sourceId)
      toast.success('Source copied to My Sources')
      navigate(`${ROUTES.sources}/${source.id}`)
    } catch (error) {
      toast.error('Could not copy source to My Sources')
      console.error(error)
    }
  }

  const verifiedPage = isSuccess && fetchStatus === 'idle' ? data : undefined
  const showError = isError || fetchStatus === 'paused'
  const publicSources = verifiedPage?.data ?? []
  const totalPages = verifiedPage?.meta?.totalPages ?? 1
  const currentPage = verifiedPage?.meta?.currentPage ?? page

  return (
    <BaseLayout title="Public Sources">
      <Card padding="lg">
        <h3 className="text-2xl font-black italic uppercase tracking-tighter mb-4">Public Sources</h3>
        {!showError && !verifiedPage && <p role="status" className="text-slate-600 dark:text-slate-400">Loading sources…</p>}
        {showError && <RequestState isError title="Could not load public sources" message={isError ? 'The app server could not load public sources.' : 'Check your connection and try again.'} action="Try again" onAction={() => { void refetch() }} isLoading={fetchStatus === 'fetching'} />}
        {verifiedPage && publicSources.length === 0 && (
          <p className="text-slate-500">No public sources yet.</p>
        )}
        <div className="space-y-3">
          {publicSources.map((source) => (
            <div key={source.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-white/10 px-4 py-4">
              <div className="min-w-0 flex-1 basis-44">
                <Link to={`${ROUTES.sources}/${source.id}`} className="font-bold text-slate-900 underline underline-offset-2 hover:text-primary-700 dark:text-white dark:hover:text-primary-300 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                  {source.title}
                </Link>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {source.authorUsername}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {source.termsCount || 0} terms
                </p>
              </div>
              {currentUser && currentUser.id !== source.userId && (
                <Button
                  variant="secondary"
                  size="sm"
                  isLoading={cloneMutation.isPending}
                  onClick={() => handleClone(source.id)}
                >
                  Copy to My Sources
                </Button>
              )}
            </div>
          ))}
        </div>
        {publicSources.length > 0 && (
          <PaginationControls currentPage={currentPage} totalPages={totalPages} onPageChange={setPage} className="mt-6" />
        )}
      </Card>
    </BaseLayout>
  )
}

export default PublicSourcesPage
