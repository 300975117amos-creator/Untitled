import { UserState } from "./models";

export const ANON_TURN_CAP = 6;

export type Profile = {
  id: string;
  state: UserState;
  one_time_paid_at: string | null;
  subscription_status: string | null;
  region: string | null;
};

// Soft transition from CRISIS -> HUNT. Once paid, the user keeps access.
// State only changes model routing and cadence, never gates the conversation.
export function maybeAdvanceState(
  current: UserState,
  paidAtIso: string | null,
  turnsSincePaid: number
): UserState {
  if (current === "landed" || current === "lapsed") return current;
  if (!paidAtIso) return current;

  const paidAt = new Date(paidAtIso).getTime();
  const hoursSince = (Date.now() - paidAt) / 36e5;

  if (current === "crisis") {
    if (hoursSince >= 72 || turnsSincePaid >= 25) return "hunt";
    return "crisis";
  }
  return current;
}
