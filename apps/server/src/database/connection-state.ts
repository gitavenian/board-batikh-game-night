import type { DatabaseState } from '@board-batikh/shared';
import { ConnectionStates } from 'mongoose';

export function describeConnectionState(state: number): DatabaseState {
  switch (state) {
    case ConnectionStates.connected:
      return 'connected';
    case ConnectionStates.connecting:
      return 'connecting';
    case ConnectionStates.disconnected:
      return 'disconnected';
    case ConnectionStates.disconnecting:
      return 'disconnecting';
    default:
      return 'unknown';
  }
}
