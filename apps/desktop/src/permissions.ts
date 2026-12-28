import type { Session } from "electron";

/**
 * The page may ask for one thing, full screen, which the player's own button needs (#873).
 * No camera, microphone, location, notifications or anything else.
 */
export function lockPermissions(ses: Session) {
  ses.setPermissionRequestHandler((_wc, permission, done) => done(permission === "fullscreen"));
  ses.setPermissionCheckHandler(() => false);
}
