/// <reference lib="webworker" />
import { findPath } from '../../game/systems/pathfinding';

interface PathRequest {
  id: number;
  type: 'findPath';
  start: { x: number; y: number };
  goal: { x: number; y: number };
  gridSize: number;
  blocked: string[];
}

self.addEventListener('message', (event: MessageEvent<PathRequest>) => {
  const msg = event.data;
  if (msg?.type === 'findPath') {
    const path = findPath(msg.start, msg.goal, msg.gridSize, new Set(msg.blocked));
    self.postMessage({ id: msg.id, path });
  }
});

export {};
