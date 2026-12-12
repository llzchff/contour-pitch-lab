/** Modifier state shared between global shortcuts and the roll (Space = hand tool). */
export const keyState = {
  /** Space is held down. */
  space: false,
  /** A drag happened while Space was held, so releasing it must not toggle playback. */
  spaceUsed: false,
};
