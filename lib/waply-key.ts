let cached: { key: string; until: number } | undefined;
export async function signingKey() {
  if (cached && cached.until > Date.now()) return cached.key;
  const response = await fetch(
    "https://wa.yogeshaihub.in/api/pdc-delivery/public-key",
    { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000) },
  );
  if (!response.ok) throw Error("Key unavailable");
  const { key } = await response.json();
  if (typeof key !== "string" || key.length !== 60) throw Error("No key");
  cached = { key, until: Date.now() + 300000 };
  return key;
}
