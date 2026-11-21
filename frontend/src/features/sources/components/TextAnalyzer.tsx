import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import ROUTES from 'src/constants/routes'
import { TextImportForm } from './TextImportForm'

const TextAnalyzer = ({ id, open }: { id: string; open: boolean }) => {
  const navigate = useNavigate()

  return (
    <section id={id} hidden={!open} aria-labelledby={`${id}-heading`} className="mt-6 space-y-4 border-t border-slate-200 pt-6 dark:border-white/10">
      <h3 id={`${id}-heading`} className="text-xl font-bold text-slate-900 dark:text-white">Text Analyzer</h3>
      <TextImportForm open={open} onSaved={(source) => {
        toast.success('Source created')
        navigate(`${ROUTES.sources}/${source.id}`)
      }} />
    </section>
  )
}

export default TextAnalyzer
