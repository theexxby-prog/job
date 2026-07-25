// Adzuna source — free API, https://developer.adzuna.com
// One call per (phrase, region). Returns normalized listing objects.

const BASE = "https://api.adzuna.com/v1/api/jobs/us/search/1";

export async function fetchAdzuna(env, daysOverride) {
  const phrases = env.SEARCH_PHRASES.split("|").map((s) => s.trim());
  const regions = env.REGIONS.split("|").map((s) => s.trim());
  const results = [];
  let errors = [];

  for (const region of regions) {
    for (const phrase of phrases) {
      const params = new URLSearchParams({
        app_id: env.ADZUNA_APP_ID,
        app_key: env.ADZUNA_APP_KEY,
        results_per_page: "50",
        what_phrase: phrase,
        where: region,
        max_days_old: daysOverride || env.MAX_DAYS_OLD || "7",
        sort_by: "date",
      });
      try {
        const res = await fetch(`${BASE}?${params}`);
        if (!res.ok) {
          errors.push(`adzuna ${res.status} for "${phrase}" / ${region}`);
          continue;
        }
        const data = await res.json();
        for (const j of data.results || []) {
          results.push({
            title: j.title?.replace(/<[^>]+>/g, "").trim() || "",
            employer: j.company?.display_name || "",
            location: j.location?.display_name || region,
            url: j.redirect_url || "",
            source: "adzuna",
            posted_date: (j.created || "").slice(0, 10),
            salary_min: j.salary_min || null,
            salary_max: j.salary_max || null,
            lat: j.latitude ?? null,
            lng: j.longitude ?? null,
            description: (j.description || "").replace(/<[^>]+>/g, "").trim(),
          });
        }
      } catch (e) {
        errors.push(`adzuna fetch failed for "${phrase}" / ${region}: ${e.message}`);
      }
    }
  }
  return { results, errors };
}
