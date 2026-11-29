export type ChargeRequest = {
  idempotencyKey: string;
  amountCents: number;
  currency: string;
  reference: string;
};

export type ChargeRow = ChargeRequest & { id: string; createdAt: string };

export type CheckoutState = 'ready' | 'checking' | 'confirmed';

export type AttemptStatus = 'sent' | 'uncertain' | 'succeeded';

export type CheckoutView = {
  orderId: string;
  state: CheckoutState;
  itemName: string;
  amountCents: number;
  currency: string;
  confirmation: { providerChargeId: string; confirmedAt: string } | null;
};

export type Evidence = {
  orderId: string;
  simulatorCharges: number | null;
  confirmedOrders: number;
  attempt: { status: AttemptStatus; idempotencyKey: string } | null;
  timeoutNextCharge: boolean | null;
};
