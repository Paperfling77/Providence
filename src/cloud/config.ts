/**
 * Supabase project for shared (multi-user) universes. The publishable key is meant to be public:
 * the database's row-level security rules (supabase/schema.sql) decide who can see and change what.
 * Never put the service_role key here.
 */
export const SUPABASE_URL = 'https://xiwkvcemjomvgqedgjsm.supabase.co'
export const SUPABASE_KEY = 'sb_publishable_tJjipFD9-YH5tVD7KOAztQ_xzcJ9SNz'

/** Where the web version of Providence lives (GitHub Pages). Shared links point here. */
export const WEB_APP_URL = 'https://paperfling77.github.io/Providence/'
