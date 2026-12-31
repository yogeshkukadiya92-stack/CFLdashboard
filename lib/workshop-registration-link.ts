export type RegistrationLinkConfig = {
  redirectUrl?: string;
  redirectButtonText?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  batch?: string;
  customBaseUrl?: string;
  facilitator?: string;
  fee?: number;
  id?: string;
  otpRequired?: boolean;
  otpFallbackEnabled?: boolean;
  paid?: boolean;
  partPayment?: boolean;
  publishUntil?: string;
  published?: boolean;
  slug?: string;
  title?: string;
  venue?: string;
};

type Workshop = {
  id: string;
  name: string;
  facilitator: string;
  batch?: string;
  isPaid: boolean;
  feesWithTax?: string;
  isPartPaymentAllow?: boolean;
  minimumPartPayment?: string;
};

export function allowsPartPayment(workshop: Pick<Workshop, "isPaid" | "isPartPaymentAllow" | "minimumPartPayment">) {
  const amount = Number(workshop.minimumPartPayment);
  return workshop.isPaid && (Boolean(workshop.isPartPaymentAllow) || (Number.isFinite(amount) && amount > 0));
}

export function workshopRegistrationLinks(
  links: Record<string, RegistrationLinkConfig>,
  slug: string,
  workshop: Workshop,
  previous?: Workshop
): Record<string, RegistrationLinkConfig> {
  const existing = links[slug] ?? Object.values(links).find(link => link.id === workshop.id);
  const priceChanged = previous?.isPaid !== workshop.isPaid || previous?.feesWithTax !== workshop.feesWithTax;
  const paid = priceChanged ? workshop.isPaid : existing?.paid ?? workshop.isPaid;
  const fee = Number(workshop.feesWithTax) || 0;
  return {
    ...links,
    [slug]: {
      batch: workshop.batch || "Main Batch",
      facilitator: workshop.facilitator || "CFL Facilitator",
      venue: "TBA",
      published: true,
      ...existing,
      id: workshop.id,
      slug,
      title: workshop.name,
      paid,
      fee: paid ? (priceChanged ? fee : existing?.fee ?? fee) : 0,
      partPayment: paid && allowsPartPayment(workshop)
    }
  };
}
