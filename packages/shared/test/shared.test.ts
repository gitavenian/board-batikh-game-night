import { describe, expect, it } from 'vitest';
import { CLIENT_EVENTS, GAME_DISPLAY_NAMES, GAME_KEYS, isGameKey, SERVER_EVENTS } from '../src';

describe('shared contracts', () => {
  it('has a display name for every game key', () => {
    expect(GAME_KEYS).toHaveLength(8);
    for (const key of GAME_KEYS) expect(GAME_DISPLAY_NAMES[key]).toBeTruthy();
  });

  it('recognises game keys', () => {
    expect(isGameKey('cah')).toBe(true);
    expect(isGameKey('poker')).toBe(false);
    expect(isGameKey(42)).toBe(false);
  });

  it('client and server event names do not collide', () => {
    const client = new Set(Object.values(CLIENT_EVENTS));
    for (const name of Object.values(SERVER_EVENTS)) expect(client.has(name as never)).toBe(false);
  });

  it('client event names are unique', () => {
    const names = Object.values(CLIENT_EVENTS);
    expect(new Set(names).size).toBe(names.length);
  });
});
