/* Optional local override for config.js.
 *
 * Copy this file to config.local.js and fill in your values. config.local.js is
 * gitignored, so your keys stay out of version control.
 *
 * To enable it, add this line to index.html right after config.js:
 *   <script src="config.local.js"></script>
 *
 *   cp config.local.example.js config.local.js
 *
 * GOOGLE_CLIENT_ID and GOOGLE_SHEET_ID are enough for Google Sheets mode.
 * The Sheet ID is the single sheet shared with your friends (Editor access).
 */
window.HABIT_CONFIG = {
  GOOGLE_CLIENT_ID: "1234567890-abcdefghijklmnop.apps.googleusercontent.com",
  GOOGLE_SHEET_ID: "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
};
