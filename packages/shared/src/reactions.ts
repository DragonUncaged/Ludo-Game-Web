// Quick emoji reactions during a match. The set is fixed so the server can
// validate them and nobody can push arbitrary text to other players.

export const REACTIONS = ['😂', '😮', '😭', '😡', '👏', '🔥'] as const;
export type Reaction = (typeof REACTIONS)[number];

/** Minimum gap between two reactions from the same player. */
export const REACTION_COOLDOWN_MS = 1500;

export function isReaction(value: unknown): value is Reaction {
  return (REACTIONS as readonly unknown[]).includes(value);
}
