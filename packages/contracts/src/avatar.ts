// AV-1 (owner 22/12): members' avatars. Adults may upload a small square photo or pick a drawn
// character; learners (children) pick a drawn character only.

/** The drawn characters (drawn by the web app; the API only checks the id). */
export const AVATAR_PRESETS = [
  "owl",
  "fox",
  "cat",
  "bear",
  "panda",
  "bunny",
  "penguin",
  "frog",
  "lion",
  "koala",
  "tiger",
  "whale",
] as const;
export type AvatarPreset = (typeof AVATAR_PRESETS)[number];

/** One member's avatar as others see it: a character, or a photo (by its version). */
export interface AvatarRef {
  principal: string;
  preset?: AvatarPreset;
  /** set when there is a photo the caller may see: changes when the photo changes */
  photo?: string;
}

/**
 * GET /v1/avatars — keyed by the ids pages use: principal ids, and also teacher and learner ids.
 * Photos of parents are shown only to staff, teachers, the parent and their own children.
 */
export interface AvatarsView {
  avatars: Record<string, AvatarRef>;
  /** the caller's own avatar, and whether a photo is allowed (not for learners) */
  me: { preset?: AvatarPreset; photo?: string; photoAllowed: boolean };
}
