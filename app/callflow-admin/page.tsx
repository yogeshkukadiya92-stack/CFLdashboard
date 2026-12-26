import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import AccessConsole from "@/components/callflow-access/console";

export const metadata = {
  title: "Users · CallFlow",
  icons: { icon: "/icons/app.svg" },
  robots: { index: false, follow: false },
};
export default async function CallFlowAdmin() {
  if (!(await verifyAuthToken((await cookies()).get(AUTH_COOKIE_NAME)?.value)))
    redirect("/login?next=/callflow-admin");
  return <AccessConsole />;
}
