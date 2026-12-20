import React from 'react'
import {
  BarChart, Bar, CartesianGrid, LineChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { BaseLayout } from 'src/features/shared/components/BaseLayout'
import { Card, Button } from 'src/features/shared/components/ui'
import { RequestState } from 'src/features/shared/components/RequestState'
import { useProgress, type ProgressPeriod } from '../api/progress'

const periods: { value: ProgressPeriod; label: string }[] = [
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
  { value: 'all', label: 'All time' },
]

const PeriodSwitch = ({ period, onChange }: { period: ProgressPeriod; onChange: (period: ProgressPeriod) => void }) => (
  <div className="flex flex-wrap gap-2" role="group" aria-label="Chart period">
    {periods.map((option) => (
      <Button
        key={option.value}
        size="sm"
        variant={period === option.value ? 'primary' : 'outline'}
        aria-pressed={period === option.value}
        onClick={() => onChange(option.value)}
      >
        {option.label}
      </Button>
    ))}
  </div>
)

const DashboardPage = () => {
  const [learntPeriod, setLearntPeriod] = React.useState<ProgressPeriod>('month')
  const [knownPeriod, setKnownPeriod] = React.useState<ProgressPeriod>('month')
  const learnt = useProgress(learntPeriod)
  const known = useProgress(knownPeriod)

  return (
    <BaseLayout title="Progress">
      <div className="mx-auto max-w-6xl space-y-6">
        <h1 className="text-3xl font-black italic uppercase tracking-tight sm:text-4xl">Learning progress</h1>

        <Card padding="lg" className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold">Words learned per period</h2>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Based on the current learning date.</p>
            </div>
            <PeriodSwitch period={learntPeriod} onChange={setLearntPeriod} />
          </div>
          {learnt.isPending ? <RequestState title="Loading progress…" /> : learnt.isError ? (
            <RequestState isError title="Could not load progress" action="Try again" onAction={() => learnt.refetch()} />
          ) : (
            <div className="h-72" aria-label="Words learned chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={learnt.data?.learntPerPeriod ?? []}
                  margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" />
                  <YAxis allowDecimals={false} width={32} />
                  <Tooltip />
                  <Bar dataKey="count" name="Words learned" fill="#2563eb" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card padding="lg" className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold">Known words over time</h2>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Current learned words accumulated by learning date.</p>
            </div>
            <PeriodSwitch period={knownPeriod} onChange={setKnownPeriod} />
          </div>
          {known.isPending ? <RequestState title="Loading progress…" /> : known.isError ? (
            <RequestState isError title="Could not load progress" action="Try again" onAction={() => known.refetch()} />
          ) : (
            <div className="h-72" aria-label="Known words chart">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={known.data?.cumulative ?? []}
                  margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" />
                  <YAxis allowDecimals={false} width={32} />
                  <Tooltip />
                  <Line type="monotone" dataKey="count" name="Known words" stroke="#10b981" strokeWidth={3} dot />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>
    </BaseLayout>
  )
}

export default DashboardPage
