// PhluxVault ABI subset used by the executor. Signatures copied from contracts/src/PhluxVault.sol.
import { parseAbi } from 'viem';

export const vaultAbi = parseAbi([
  'function execute(address target, address spender, bytes data, address tokenIn, uint256 amountIn, address tokenOut, uint256 minOut) returns (uint256 amountOut)',
  'function bridgeCash(address target, bytes data, uint256 amount)',
  'function agent() view returns (address)',
  'function usdc() view returns (address)',
  'function permit2() view returns (address)',
  'function paused() view returns (bool)',
  'function policy() view returns (uint256 maxTradeUsdc, uint256 dailyCapUsdc, uint256 dailyBridgeCapUsdc)',
  'function currentDay() view returns (uint256)',
  'function spentUsdcByDay(uint256 day) view returns (uint256)',
  'function allowedToken(address token) view returns (bool)',
  'error NotAgent()',
  'error IsPaused()',
  'error TargetNotAllowed(address target)',
  'error TokenNotAllowed(address token)',
  'error SpenderNotAllowed(address spender)',
  'error SameToken()',
  'error TradeCapExceeded(uint256 amount, uint256 cap)',
  'error DailyCapExceeded(uint256 spent, uint256 cap)',
  'error InsufficientOutput(uint256 received, uint256 minOut)',
  'error CallFailed(bytes reason)',
]);

export const erc20BalanceAbi = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
]);
