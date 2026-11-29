/* Cloud configuration (Supabase).
 *
 * Leave both values empty to keep the app completely local: guest mode still
 * works, and the Account button explains how to turn cloud sync on.
 *
 * Find these in your Supabase project:
 *   Project Settings -> API -> Project URL
 *   Project Settings -> API -> Project API keys -> anon public
 *
 * The anon key is safe to ship in a web app. Row Level Security in
 * supabase/schema.sql is what protects each user's data. Never put the
 * service_role key in this file.
 */
window.HABIT_CONFIG = {
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
};
