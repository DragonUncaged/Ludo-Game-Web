import { useCallback, useEffect, useState } from 'react';
import type { Room } from '@colyseus/sdk';
import { REACTION_COOLDOWN_MS } from '@ludo/shared';
import type { Reaction, ReactionEvent } from '@ludo/shared';
import { sfx } from '../lib/sfx';

const SHOW_MS = 2200;

export interface ShownReaction {
  /** Changes on every reaction, so repeating the same emoji replays the pop. */
  id: number;
  emoji: Reaction;
}

/** Latest reaction per seat, each cleared after a moment, plus a rate-limited sender. */
export function useReactions(room: Room | null) {
  const [shown, setShown] = useState<Record<number, ShownReaction>>({});
  const [coolingDown, setCoolingDown] = useState(false);

  useEffect(() => {
    if (!room) return;
    let nextId = 1;
    const timers = new Map<number, ReturnType<typeof setTimeout>>();
    const unbind = room.onMessage<ReactionEvent>('reaction', ({ seat, emoji }) => {
      const id = nextId++;
      sfx.react();
      setShown((s) => ({ ...s, [seat]: { id, emoji } }));
      clearTimeout(timers.get(seat));
      timers.set(
        seat,
        setTimeout(() => {
          setShown(({ [seat]: _done, ...rest }) => rest);
        }, SHOW_MS)
      );
    });
    return () => {
      unbind();
      timers.forEach((t) => clearTimeout(t));
      setShown({});
    };
  }, [room]);

  useEffect(() => {
    if (!coolingDown) return;
    const t = setTimeout(() => setCoolingDown(false), REACTION_COOLDOWN_MS);
    return () => clearTimeout(t);
  }, [coolingDown]);

  const react = useCallback(
    (emoji: Reaction) => {
      room?.send('react', { emoji });
      setCoolingDown(true);
    },
    [room]
  );

  return { shown, coolingDown, react };
}
