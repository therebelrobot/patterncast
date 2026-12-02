import { encode } from 'uqr'

/** Where the signalling Worker lives. Set `VITE_SIGNAL_URL` at build time; empty disables pairing. */
export const SIGNAL_URL = (import.meta.env.VITE_SIGNAL_URL ?? '').replace(/\/+$/, '')
