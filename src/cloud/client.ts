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
  realtime: { params: { eventsPerSecond: 30 } },
})
