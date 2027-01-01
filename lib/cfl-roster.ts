import { createHash } from "node:crypto";
// Reviewed CFL login and profile pairs. Names and tags never grant access.
const roster = new Map<string, "test" | "LP" | "BJS">([
  ["c4a258ed1562a0cdfb1ed970c5b8a2678ba86c6d453ed122ea8cf701887eec03", "test"],
  ["a5ebd937fc2666f98c02256bf759b4545c3c74fe484b776e00baf4412ea89950", "test"],
  ["f8d906cf8568c1d51649e7b51f01d7c8d5739763db7cff06e063b4a1ef49d7cc", "test"],
  ["0218e5d6af8c7f853469dd1df88bfa6505b3025de34a6434a394a0aeff0402a8", "test"],
  ["6289602822372f1343b13ac95388439245c6509303b06e7ed7f9f05a448a8371", "test"],
  ["a129e13248dda77f125d31aa96b45eb27c12dcc31491e2f78b66bd71a9d0b31f", "BJS"],
  ["6a87f2e37c578f9031868f08d4e268177f4a6700dbff38fc21c663bd7167ad4e", "LP"],
  ["464a20110edc960b03dbf617aec66939d9a46da13ea35d61797c3aaea8aa435c", "BJS"],
  ["53c5560ac239ec8b0139b5b07becff9d47ef122b33f235089c76ab83339417f0", "BJS"],
  ["dfb5cc171c239e0a6dd94335d52e2698c80e08a8a4110c0616da01860112b922", "BJS"],
  ["56d17b6c26b86e9afeaf92c255aec71f505cc964f19af20f6f5d6baf39cfddd4", "BJS"],
  ["d0ba9008e60961ac84251955491690a78888aac61eb1656b55e6099f43d3364e", "BJS"],
]);
export function historyScope(userId: string, person?: string | null) {
  return roster.get(
    createHash("sha256")
      .update(userId + "|" + (person || "-"))
      .digest("hex"),
  );
}
export function testLogin(identity: {
  userId: string;
  salesPersonId: string;
  sessionId?: string;
}) {
  return (
    historyScope(
      identity.userId,
      identity.sessionId ? null : identity.salesPersonId,
    ) === "test"
  );
}
export function demoLead(id: string, profile: string, assigned?: string) {
  return (
    assigned === profile &&
    profile.startsWith("play-review-") &&
    id.startsWith("play-review-")
  );
}
