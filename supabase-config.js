// Supabase connection, shared by the quote form and /admin.
// Both values are meant to be public. Row-level security in supabase/schema.sql protects the data.
// NEVER put the secret / service_role key here.
window.FRONTLINE_DB = {
  url: '', // e.g. https://abcdefgh.supabase.co
  key: '', // the "publishable" key (sb_publishable_...) or legacy "anon" key
};
