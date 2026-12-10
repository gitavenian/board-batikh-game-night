/** Reasons a command was refused; shown as a small message on that phone. */
export const REJECTION_CODES = [
  'notAllowed',
  'wrongDevice',
  'wrongPhase',
  'notYourTurn',
  'notInGame',
  'paused',
  'alreadySubmitted',
  'editNotAllowed',
  'timeAlreadyAdded',
  'addTimeNotAvailable',
  'invalidPayload',
  'alreadyTaken',
  'noActiveGame',
  'rateLimited',
  /** The command was meant for a phase that has already ended (double tap, slow network). */
  'stalePhase',
  /** The phase timer already ran out; the server is closing the phase. */
  'timeUp',
  /** Start: not every lobby player is connected yet (use Start now to start with those present). */
  'waitingForPlayers',
  /** No valid round can proceed with the eligible content — the laptop host decides (skip round / end game). */
  'contentExhausted',
  /**
   * CAH: the submitted card(s) can't be played on this black card — the player picks other cards. Generic
   * on purpose: it never says why (private restrictions are never revealed).
   */
  'combinationNotAllowed',
] as const;
export type RejectionCode = (typeof REJECTION_CODES)[number];

export interface RejectedPayload {
  code: RejectionCode;
  /** The command that was refused. */
  event: string;
  message?: string;
}
