/** Room code from a scanned QR (the invite link, or just the code); null when it is something else. */
export function roomCodeIn(text: string): string | null {
  const m = /\/room\/([A-Za-z0-9]{5})\/?(?:[?#].*)?$/.exec(text.trim()) ?? /^([A-Za-z0-9]{5})$/.exec(text.trim());
  return m ? m[1].toUpperCase() : null;
}
