export interface CountryCount { country: string; followers: number }

/** Reads `follower_demographics` by country. Meta may put the time frame before the country, so the last dimension counts. */
export function readCountries(body: any): CountryCount[] {
  const results = body?.data?.[0]?.total_value?.breakdowns?.[0]?.results;
  if (!Array.isArray(results)) return [];
  return results.map((row) => ({ country: String(row.dimension_values?.at(-1) ?? ''), followers: Number(row.value) }))
    .filter((row) => /^[A-Z]{2}$/.test(row.country) && row.followers > 0);
}
