/**
 * Unsaved card edits (owner D6 2026-12-14): while the card editor holds changes that are not saved,
 * leaving it (another card, a new card, Cancel, Back to packs, another admin section, closing the tab)
 * asks first. One editor exists at a time, so one module-level flag is enough.
 */
let dirty = false;
export const DISCARD_MESSAGE = 'Discard your unsaved changes to this card?';
export function setUnsavedCard(value: boolean): void {
  dirty = value;
}
/** true = go ahead (nothing unsaved, or the user chose to discard). */
export function confirmDiscardCard(): boolean {
  if (!dirty) return true;
  if (!window.confirm(DISCARD_MESSAGE)) return false;
  dirty = false;
  return true;
}
