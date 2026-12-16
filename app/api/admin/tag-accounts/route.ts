import { NextRequest } from "next/server";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { availableTags, tagDb, reply } from "@/lib/tag-db";
import { randomBytes, scrypt } from "node:crypto";
import { promisify } from "node:util";

async function handle(req: NextRequest) {
  if (!(await verifyAuthToken(req.cookies.get(AUTH_COOKIE_NAME)?.value)))
    return reply({ error: "Admin login required" }, 403);
  try {
    const db = await tagDb();
    const tags = await availableTags(db);
    if (req.method !== "GET") {
      if (!req.headers.get("content-type")?.startsWith("application/json"))
        return reply({ error: "JSON required" }, 400);
      const body = await req.json();
      const username = String(body.username ?? "")
        .trim()
        .toLowerCase();
      if (!/^[a-z0-9._@-]{3,100}$/.test(username))
        return reply({ error: "Use 3–100 letters, numbers or . _ @ -" }, 400);
      if (req.method === "DELETE")
        await db.query("DELETE FROM cfl_tag_accounts WHERE username=$1", [
          username,
        ]);
      else {
        if (
          !tags.includes(body.tag) ||
          typeof body.password !== "string" ||
          body.password.length < 12 ||
          body.password.length > 128
        )
          return reply(
            {
              error:
                "Select a workshop tag and enter a 12–128 character password.",
            },
            400,
          );
        const salt = randomBytes(24).toString("hex");
        const digest = (await promisify(scrypt)(
          body.password,
          salt,
          64,
        )) as Buffer;
        const result = await db.query(
          "INSERT INTO cfl_tag_accounts(username,tag,salt,digest) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
          [username, body.tag, salt, digest.toString("hex")],
        );
        if (!result.rowCount)
          return reply({ error: "Username already exists." }, 409);
      }
    }
    return reply({
      tags,
      users: (
        await db.query(
          "SELECT username,tag FROM cfl_tag_accounts ORDER BY username",
        )
      ).rows,
    });
  } catch {
    return reply({ error: "Unable to access tag accounts." }, 503);
  }
}
export { handle as GET, handle as POST, handle as DELETE };
