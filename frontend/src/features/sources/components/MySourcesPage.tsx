import React from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { BaseLayout } from 'src/features/shared/components/BaseLayout'
import { Button, Card, Input, Textarea } from 'src/features/shared/components/ui'
import { PaginationControls } from 'src/features/shared/components/PaginationControls'
import ROUTES from 'src/constants/routes'
import { useSources } from '../api/getSources'
import { useCreateSource } from '../api/createSource'
import { useUpdateSource } from '../api/updateSource'
import type { Source } from '../types'
import { RequestState } from 'src/features/shared/components/RequestState'
import { EditButton, OpenButton } from 'src/features/shared/components/ActionIconButtons'
import { SourceProgressSummary } from './SourceProgressSummary'

const PAGE_SIZE = 8

const MySourcesPage: React.FC = () => {
  const navigate = useNavigate()
  const [page, setPage] = React.useState(1)
  const { data: mySourcesResponse, isLoading: isMyLoading, error, refetch, isFetching } = useSources({ page, perPage: PAGE_SIZE })
  const createSourceMutation = useCreateSource()
  const updateSourceMutation = useUpdateSource()
  const [title, setTitle] = React.useState('')
  const [description, setDescription] = React.useState('')
  const [editingId, setEditingId] = React.useState<number | null>(null)
  const [editTitle, setEditTitle] = React.useState('')
  const [editDescription, setEditDescription] = React.useState('')

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!title.trim()) return

    try {
      const source = await createSourceMutation.mutateAsync({
        source: {
          title: title.trim(),
          description: description.trim() || null,
        },
      })
      toast.success('Source created')
      setTitle('')
      setDescription('')
      navigate(`${ROUTES.sources}/${source.id}`)
    } catch (error) {
      toast.error('Could not create source')
      console.error(error)
    }
  }

  const startEditing = (source: Source) => {
    setEditingId(source.id)
    setEditTitle(source.title)
    setEditDescription(source.description ?? '')
  }

  const saveEdit = async (source: Source) => {
    const title = editTitle.trim()
    const description = editDescription.trim()
    if (!title) return

    const changes: { title?: string; description?: string | null } = {}
    if (title !== source.title.trim()) changes.title = title
    if (description !== (source.description ?? '').trim()) changes.description = description || null
    if (Object.keys(changes).length === 0) {
      setEditingId(null)
      return
    }

    try {
      await updateSourceMutation.mutateAsync({
        id: source.id,
        source: changes,
      })
      toast.success('Source updated')
      setEditingId(null)
    } catch (error) {
      toast.error('Could not update source')
      console.error(error)
    }
  }

  const mySources = mySourcesResponse?.data || []
  const totalPages = mySourcesResponse?.meta?.totalPages || 1
  const currentPage = mySourcesResponse?.meta?.currentPage || page

  return (
    <BaseLayout title="My Sources">
      <div className="space-y-8">
        <Card padding="lg">
          <form onSubmit={handleCreate} className="space-y-4">
            <Input
              label="Source Name"
              placeholder="Source title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              fullWidth
            />
            <Textarea
              label="Description (optional)"
              placeholder="Short description or a link to the original material, for example a YouTube video URL"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              fullWidth
            />
            <Button
              type="submit"
              variant="primary"
              isLoading={createSourceMutation.isPending}
              disabled={!title.trim() || createSourceMutation.isPending}
            >
              Create
            </Button>
          </form>
        </Card>

        <Card padding="lg">
          <h3 className="text-2xl font-black italic uppercase tracking-tighter mb-4">My Sources</h3>
          {isMyLoading && <p role="status" className="text-slate-600 dark:text-slate-400">Loading sources…</p>}
          {error && <RequestState isError title="Could not load your sources" message="Check your connection and try again." action="Try again" onAction={() => { void refetch() }} isLoading={isFetching} />}
          {!isMyLoading && !error && mySources.length === 0 && (
            <p className="text-slate-500">No sources yet. Create one above.</p>
          )}

          <div className="space-y-3">
            {mySources.map((source) => (
              <div key={source.id} role="group" aria-label={`Source: ${source.title}`} tabIndex={editingId === source.id ? undefined : 0}
                onClick={(event) => {
                  if (editingId === source.id || (event.target as HTMLElement).closest('button,input')) return
                  navigate(`${ROUTES.sources}/${source.id}`)
                }}
                onKeyDown={(event) => {
                  if (editingId !== source.id && !(event.target as HTMLElement).closest('button,input') && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault()
                    navigate(`${ROUTES.sources}/${source.id}`)
                  }
                }}
                className="rounded-2xl border border-slate-200 dark:border-white/10 px-4 py-4 space-y-4 cursor-pointer hover:border-primary-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500">
                {editingId === source.id ? (
                  <div className="space-y-3">
                    <Input
                      label="Title"
                      value={editTitle}
                      onChange={(event) => setEditTitle(event.target.value)}
                      autoFocus
                      fullWidth
                    />
                    <Textarea
                      label="Description (optional)"
                      placeholder="Short description or a link to the original material, for example a YouTube video URL"
                      value={editDescription}
                      onChange={(event) => setEditDescription(event.target.value)}
                      fullWidth
                    />
                    <div className="flex gap-2">
                      <Button size="sm" variant="primary" isLoading={updateSourceMutation.isPending} onClick={() => saveEdit(source)}>
                        Save
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setEditingId(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 basis-44">
                        <p className="font-bold text-slate-900 dark:text-white [overflow-wrap:anywhere]">{source.title}</p>
                        {source.description && (
                          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line [overflow-wrap:anywhere]">{source.description}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <span className="text-[10px] uppercase font-black tracking-widest px-2 py-1 rounded-full border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300">
                        {source.termsCount || 0} terms
                      </span>
                    </div>
                    <SourceProgressSummary progress={source} />
                    <div className="flex justify-end gap-2">
                      <EditButton onClick={() => startEditing(source)} />
                      <OpenButton onClick={() => navigate(`${ROUTES.sources}/${source.id}`)} />
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
          {!isMyLoading && mySources.length > 0 && (
            <PaginationControls currentPage={currentPage} totalPages={totalPages} onPageChange={setPage} className="mt-6" />
          )}
        </Card>
      </div>
    </BaseLayout>
  )
}

export default MySourcesPage
