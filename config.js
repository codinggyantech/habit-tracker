/* Runtime configuration. Empty values keep the app local-only.
 *
 * At deploy time, .github/workflows/deploy.yml rewrites this file from GitHub
 * Secrets/Variables, so real values are never committed. Locally you can edit
 * this file directly or use config.local.js (gitignored).
 *
 * GOOGLE_CLIENT_ID — OAuth Client ID from Google Cloud Console. Public by
 *   design (safe in a browser); add the deployed URL as an authorised origin.
 * GOOGLE_SHEET_ID — the ONE sheet used for everything: Goals, Logs, Tasks,
 *   Summary, Friends, SharedGoals, Members and Contributions. The owner shares
 *   this sheet with friends as Editors.
 * SUPABASE_URL / SUPABASE_ANON_KEY — optional; leave empty for Sheets-only mode.
 *   Never put a service_role key here.
 */
window.HABIT_CONFIG = {
  GOOGLE_CLIENT_ID: "",
  GOOGLE_SHEET_ID: "",
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
};
