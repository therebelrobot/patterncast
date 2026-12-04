/**
 * What the browser tests share with their Playwright config.
 *
 * The signalling address is deliberately a closed port: nothing answers the upgrade or `/health`,
 * which is exactly how an outage looks from the browser. Each test decides what `/health` says.
 */

/** Nothing listens here, so a WebSocket upgrade fails the way it does when the Worker is gone. */
export const SILENT_SIGNAL_URL = 'http://127.0.0.1:43117'

/** The dev server's port, fixed so a test cannot silently talk to somebody else's server. */
export const APP_PORT = 4313
