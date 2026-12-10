import { useEffect } from 'react'
import { ensureSession } from './lib/supabase'
export default function App() {
  useEffect(() => { void ensureSession().catch(console.error) }, [])
  return <main><h1>Recall</h1><p>Search links, notes and screenshots by vague memory.</p></main>
}
