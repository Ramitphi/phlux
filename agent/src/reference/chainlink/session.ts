// US-equity 24/5 session per Chainlink: Sun 20:00 ET -> Fri 20:00 ET. Holidays are not flagged
// onchain (https://docs.chain.link/data-feeds/tokenized-equity-feeds); stale-in-session covers them.
const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** true while 24/5 feeds publish (any of pre, regular, post, overnight). */
export function in24x5Session(now: Date): boolean {
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  const eightPm = 20 * 60;
  switch (parts.weekday) {
    case 'Mon':
    case 'Tue':
    case 'Wed':
    case 'Thu':
      return true;
    case 'Fri':
      return minutes < eightPm;
    case 'Sun':
      return minutes >= eightPm;
    default:
      return false;
  }
}
