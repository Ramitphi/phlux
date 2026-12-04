// TODO(WP-20): move PARENT_ENS into @phlux/config once the ENS registry lands there.
export const PARENT_ENS = 'phluxtrade.eth';
export const ensFor = (handle: string) => `${handle}.${PARENT_ENS}`;
/** Handle rules: 3–32 chars, lowercase a–z, 0–9 and inner hyphens (a valid ENS label). */
export const isValidHandle = (h: string) => /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/.test(h);
