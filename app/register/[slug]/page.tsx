import RegistrationPage from "./registration-page";
import { isDbEnabled } from "@/lib/db";
import { publicRegistrationJson } from "@/lib/public-registration-cache";
import type { LiveState } from "@/lib/live-state";

// Load current public configuration during the document request, so the form is
// in the HTML and does not wait for JavaScript followed by another API request.
export const dynamic = "force-dynamic";

export default async function Page({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const workshopId = typeof query.wid === "string" ? query.wid : "";
  let initialState: LiveState | null = null;
  if (await isDbEnabled()) {
    try {
      initialState = JSON.parse(await publicRegistrationJson(slug.slice(0, 300), workshopId.slice(0, 300))) as LiveState;
    } catch {
      // Retain the client retry and local-preview fallback on transient errors.
    }
  }
  return <RegistrationPage key={`${slug}:${workshopId}`} initialState={initialState} />;
}
