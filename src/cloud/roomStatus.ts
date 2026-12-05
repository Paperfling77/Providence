/** Live room (avatars, cursors, co-editing) state per universe, for "Copy diagnostics". */
export const roomStatus = new Map<string, { state: string; error: string | null; peers: number; lastAnnounce?: string }>()
