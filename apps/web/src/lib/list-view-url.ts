export type SearchParamBag = Record<string, string | string[] | undefined>;
export type SearchParamInput = URLSearchParams | SearchParamBag;

function rawValues(input: SearchParamInput, key: string): string[] {
  if (input instanceof URLSearchParams) return input.getAll(key);
  const value = input[key];
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

/** Read a scalar query parameter from either Next.js page props or URLSearchParams. */
export function readSearchParam(
  input: SearchParamInput,
  key: string,
): string | undefined {
  return readSearchParamValues(input, key)[0];
}

/**
 * Read comma-separated or repeated values. Empty tokens are discarded and
 * duplicate values preserve their first occurrence.
 */
export function readSearchParamValues(
  input: SearchParamInput,
  key: string,
): string[] {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const raw of rawValues(input, key)) {
    for (const part of raw.split(",")) {
      const value = part.trim();
      if (!value || seen.has(value)) continue;
      seen.add(value);
      values.push(value);
    }
  }
  return values;
}

/** Serialize a list of values as one compact comma-separated query parameter. */
export function writeSearchParamValues(
  params: URLSearchParams,
  key: string,
  values: readonly string[],
): void {
  if (values.length > 0) params.set(key, values.join(","));
  else params.delete(key);
}

export function writeSearchParam(
  params: URLSearchParams,
  key: string,
  value: string | number | null | undefined,
): void {
  if (value === null || value === undefined || value === "") params.delete(key);
  else params.set(key, String(value));
}
