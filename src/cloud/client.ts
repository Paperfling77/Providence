import { createClient } from '@supabase/supabase-js'
import { SUPABASE_KEY, SUPABASE_URL } from './config'

/**
 * Dev aid: open the browser preview with ?profile=2 to get a separate local database and a
 * separate sign-in in that tab, so two users can be tested side by side in one browser.
 */
export const devProfile = new URLSearchParams(location.search).get('profile') ?? ''

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,
    storageKey: devProfile ? `providence-auth-${devProfile}` : 'providence-auth',
  },
  // Heartbeats run in a worker so the live connection stays up while the window is in the background.
  realtime: { params: { eventsPerSecond: 30 }, worker: true },
  // No request may hang forever (a stuck upload would hold up every later change).
  global: {
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      const limit = AbortSignal.timeout(30_000)
      return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit })
    },
  },
})
