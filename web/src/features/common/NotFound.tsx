import { Link } from 'react-router-dom'
import { Compass } from 'lucide-react'
import { useMe } from '@/app/session'

export default function NotFound({ text }: { text?: string }) {
  const me = useMe()
  return (
    <div className="flex flex-col items-center justify-center py-24 text-center">
      <Compass aria-hidden className="mb-4 h-10 w-10 text-ink-3" />
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="mt-2 max-w-md text-ink-2">{text ?? 'This page does not exist or is not part of your access.'}</p>
      {me.nav[0] && <Link to={me.nav[0].home} className="btn-primary mt-6">Go to {me.nav[0].name} home</Link>}
    </div>
  )
}
