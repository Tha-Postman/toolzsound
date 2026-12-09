
// Public configuration only.
// Never put the Supabase service-role key in this file.

window.APP_CONFIG = {
  SUPABASE_URL: "https://sbssdumfoxkbqqcrqcaq.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_x9v-qPE4UM_DUxinG7VapA_DjbbZiLS",
  API_BASE: "/api"
};

window.sb =
  window.supabase &&
  window.APP_CONFIG.SUPABASE_URL.startsWith("https://") &&
  !window.APP_CONFIG.SUPABASE_URL.includes("YOUR_SUPABASE") &&
  window.APP_CONFIG.SUPABASE_ANON_KEY !== "YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY"
    ? window.supabase.createClient(
        window.APP_CONFIG.SUPABASE_URL,
        window.APP_CONFIG.SUPABASE_ANON_KEY
      )
    : null;
