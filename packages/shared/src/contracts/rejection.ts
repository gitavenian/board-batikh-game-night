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
] as const;
export type RejectionCode = (typeof REJECTION_CODES)[number];

export interface RejectedPayload {
  code: RejectionCode;
  /** The command that was refused. */
  event: string;
  message?: string;
}
