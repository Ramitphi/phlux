// Live switches (builder decision, WP-45): vault creation, ENS registration, trade execution and the Hedera action are ON by
// default. Setting the env var to "false" turns that action off (emergency kill switch).
export type LiveSwitch = 'VAULTS_LIVE' | 'ENS_REGISTER_LIVE' | 'EXECUTE_LIVE' | 'HEDERA_ACTION_LIVE' | 'ORDERS_LIVE';

export function isLive(
  name: LiveSwitch,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (env[name] ?? '').trim().toLowerCase() !== 'false';
}
