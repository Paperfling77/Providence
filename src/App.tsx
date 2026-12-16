import { useEffect, useState } from 'react'
import { onSaveError } from './data/drivers'
import { PasswordRecovery } from './cloud/auth'
import { HashRouter, Route, Routes } from 'react-router'
import { useBack, useTrackPages } from './navHistory'
import CategoryPage from './pages/CategoryPage'
import EntryPage from './pages/EntryPage'
import Home from './pages/Home'
import Overview from './pages/Overview'
import EntryTypes from './pages/EntryTypes'
import Templates from './pages/Templates'
import UniverseLayout from './pages/UniverseLayout'
import History from './pages/History'
import Timeline from './pages/Timeline'
import Web from './pages/Web'
import WorldMap from './pages/WorldMap'

// HashRouter: the desktop app loads from a file/custom protocol, where path routing can't refresh.
export default function App() {
  return (
    <HashRouter>
      <PageTracker />
      <SaveWarning />
      <PasswordRecovery />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/u/:uid" element={<UniverseLayout />}>
          <Route index element={<Overview />} />
          <Route path="c/:cid" element={<CategoryPage />} />
          <Route path="e/:eid" element={<EntryPage />} />
          <Route path="types" element={<EntryTypes />} />
          <Route path="templates" element={<Templates />} />
          <Route path="history" element={<History />} />
          <Route path="web" element={<Web />} />
          <Route path="timeline" element={<Timeline />} />
          <Route path="map" element={<WorldMap />} />
          <Route path="map/:owner" element={<WorldMap />} />
        </Route>
      </Routes>
    </HashRouter>
  )
}

/** Remembers visited pages for Back; the mouse's back button and Alt+Left also go back. */
function PageTracker() {
  useTrackPages()
  const { back } = useBack()
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) (e.preventDefault(), back())
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key === 'ArrowLeft') (e.preventDefault(), back())
    }
    window.addEventListener('mouseup', onMouse)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mouseup', onMouse)
      window.removeEventListener('keydown', onKey)
    }
  }, [back])
  return null
}

/** Web: the browser refused to save (usually out of space). Changes stay in this tab until it works. */
function SaveWarning() {
  const [error, setError] = useState<Error | null>(null)
  useEffect(() => onSaveError(setError), [])
  if (!error) return null
  return (
    <div role="alert" className="fixed inset-x-0 top-0 z-50 bg-danger px-4 py-2 text-center text-sm text-white">
      Your browser won't save Providence's data ({error.message}). Keep this tab open and back up your universes (Back up on a
      universe's page), or free some space in the browser.
    </div>
  )
}
