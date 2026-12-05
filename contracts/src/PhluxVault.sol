// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IPermit2} from "./interfaces/IPermit2.sol";

/// @title PhluxVault
/// @notice Per-user, per-chain vault. The owner keeps custody; the Phlux agent key may only trade
///         between allowlisted tokens through allowlisted targets, within onchain USDC caps.
/// @dev Deployed by PhluxVaultFactory via CREATE2. The constructor takes no arguments so the init
///      code (and therefore the vault address) is identical on every EVM chain; chain-specific
///      configuration is passed once through `initialize`.
contract PhluxVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice USDC-denominated limits on what the agent can do.
    /// @dev Daily caps use a fixed UTC day bucket (`block.timestamp / 1 days`), not a sliding 24h
    ///      window. It is cheap and simple; the trade-off is that up to 2x a cap can be spent across
    ///      a day boundary (end of day N + start of day N+1).
    struct Policy {
        uint256 maxTradeUsdc;
        uint256 dailyCapUsdc;
        uint256 dailyBridgeCapUsdc;
    }

    /// @notice The factory that deployed this vault; the only address allowed to call `initialize`.
    address public immutable factory;

    address public owner;
    address public agent;
    bool public paused;
    bool public initialized;

    /// @notice The cash token on this chain, used for cap accounting (USDC; USDG on Robinhood Chain).
    address public usdc;
    /// @notice Uniswap Permit2 on this chain (address(0) if unsupported).
    address public permit2;

    Policy public policy;

    mapping(address => bool) public allowedTarget;
    mapping(address => bool) public allowedToken;
    /// @notice USDC spent by the agent via `execute`, per UTC day index.
    mapping(uint256 => uint256) public spentUsdcByDay;
    /// @notice USDC bridged by the agent via `bridgeCash`, per UTC day index.
    mapping(uint256 => uint256) public bridgedUsdcByDay;

    event Initialized(address indexed owner, address indexed agent, address usdc, address permit2);
    event Executed(
        address indexed target, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut
    );
    event OwnerExecuted(
        address indexed target, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut
    );
    event Bridged(address indexed target, uint256 amount);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);
    event PolicySet(uint256 maxTradeUsdc, uint256 dailyCapUsdc, uint256 dailyBridgeCapUsdc);
    event AgentSet(address indexed agent);
    event AllowedTargetSet(address indexed target, bool allowed);
    event AllowedTokenSet(address indexed token, bool allowed);
    event Paused();
    event Unpaused();

    error NotFactory();
    error NotOwner();
    error NotAgent();
    error AlreadyInitialized();
    error ZeroAddress();
    error IsPaused();
    error TargetNotAllowed(address target);
    error TokenNotAllowed(address token);
    error SpenderNotAllowed(address spender);
    error SameToken();
    error TradeCapExceeded(uint256 amount, uint256 cap);
    error DailyCapExceeded(uint256 spent, uint256 cap);
    error BridgeCapExceeded(uint256 bridged, uint256 cap);
    error InsufficientOutput(uint256 received, uint256 minOut);
    error CallFailed(bytes reason);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyAgent() {
        if (msg.sender != agent) revert NotAgent();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert IsPaused();
        _;
    }

    constructor() {
        factory = msg.sender;
    }

    /// @notice One-shot setup, callable only by the factory.
    /// @param owner_ User EOA with full control.
    /// @param agent_ Phlux agent key (trade-only). May be address(0) to start with no agent.
    /// @param policy_ Initial USDC caps.
    /// @param targets Allowlisted call targets (DEX routers, bridges) for this chain.
    /// @param tokens Allowlisted tokens (USDC + stock tokens) for this chain.
    /// @param usdc_ Cash token on this chain (USDC; USDG on Robinhood Chain).
    /// @param permit2_ Uniswap Permit2 on this chain, or address(0).
    function initialize(
        address owner_,
        address agent_,
        Policy calldata policy_,
        address[] calldata targets,
        address[] calldata tokens,
        address usdc_,
        address permit2_
    ) external {
        if (msg.sender != factory) revert NotFactory();
        if (initialized) revert AlreadyInitialized();
        if (owner_ == address(0) || usdc_ == address(0)) revert ZeroAddress();
        initialized = true;

        owner = owner_;
        agent = agent_;
        usdc = usdc_;
        permit2 = permit2_;
        policy = policy_;
        for (uint256 i; i < targets.length; ++i) {
            allowedTarget[targets[i]] = true;
            emit AllowedTargetSet(targets[i], true);
        }
        for (uint256 i; i < tokens.length; ++i) {
            allowedToken[tokens[i]] = true;
            emit AllowedTokenSet(tokens[i], true);
        }
        emit Initialized(owner_, agent_, usdc_, permit2_);
        emit PolicySet(policy_.maxTradeUsdc, policy_.dailyCapUsdc, policy_.dailyBridgeCapUsdc);
    }

    // ------------------------------------------------------------------ agent

    /// @notice Swap `amountIn` of `tokenIn` for at least `minOut` of `tokenOut` by calling `target`.
    /// @dev Approves exactly `amountIn` to `spender` for the duration of the call, then resets it.
    ///      If `spender == permit2`, the vault approves Permit2 and then grants `target` a Permit2
    ///      allowance of `amountIn` expiring this block (Uniswap Universal Router pattern); both are
    ///      reset afterwards. The output must land in this vault; it is checked by balance delta.
    /// @param target Allowlisted contract to call (e.g. Uniswap Universal Router).
    /// @param spender Address that pulls `tokenIn`: an allowlisted target, or `permit2`.
    /// @param data Calldata for `target`.
    /// @param tokenIn Allowlisted token sold.
    /// @param amountIn Exact amount of `tokenIn` approved (and counted against caps if USDC).
    /// @param tokenOut Allowlisted token bought.
    /// @param minOut Minimum increase in the vault's `tokenOut` balance.
    /// @return amountOut Actual increase in the vault's `tokenOut` balance.
    function execute(
        address target,
        address spender,
        bytes calldata data,
        address tokenIn,
        uint256 amountIn,
        address tokenOut,
        uint256 minOut
    ) external onlyAgent nonReentrant whenNotPaused returns (uint256 amountOut) {
        if (tokenIn == usdc) _spendUsdc(amountIn);
        amountOut = _swap(target, spender, data, tokenIn, amountIn, tokenOut, minOut);
        emit Executed(target, tokenIn, tokenOut, amountIn, amountOut);
    }

    /// @notice Send `amount` of vault USDC through an allowlisted bridge (cash rebalancing).
    /// @dev Known limitation: the destination receiver is encoded in bridge-specific calldata and is
    ///      NOT verified onchain, so a compromised agent could bridge to another address. This is
    ///      mitigated by allowlisting bridge contracts and a separate, low `dailyBridgeCapUsdc`.
    /// @param target Allowlisted bridge contract; it is approved for exactly `amount` and reset after.
    /// @param data Bridge calldata (destination chain + receiver = this vault's address there).
    /// @param amount USDC amount to bridge.
    function bridgeCash(address target, bytes calldata data, uint256 amount)
        external
        onlyAgent
        nonReentrant
        whenNotPaused
    {
        if (!allowedTarget[target]) revert TargetNotAllowed(target);
        uint256 day = currentDay();
        uint256 bridged = bridgedUsdcByDay[day] + amount;
        if (bridged > policy.dailyBridgeCapUsdc) revert BridgeCapExceeded(bridged, policy.dailyBridgeCapUsdc);
        bridgedUsdcByDay[day] = bridged;

        IERC20(usdc).forceApprove(target, amount);
        _call(target, data);
        IERC20(usdc).forceApprove(target, 0);

        emit Bridged(target, amount);
    }

    // ------------------------------------------------------------------ owner

    /// @notice Owner override: same swap as `execute` but without the per-trade and daily caps, and not
    ///         counted toward the agent's daily bucket. Used when the user approves an over-limit trade.
    /// @dev Allowlists, Permit2 handling, approval reset and `minOut` are still enforced. Works while
    ///      paused: pausing stops the agent, not the owner. Parameters as in `execute`.
    function ownerExecute(
        address target,
        address spender,
        bytes calldata data,
        address tokenIn,
        uint256 amountIn,
        address tokenOut,
        uint256 minOut
    ) external onlyOwner nonReentrant returns (uint256 amountOut) {
        amountOut = _swap(target, spender, data, tokenIn, amountIn, tokenOut, minOut);
        emit OwnerExecuted(target, tokenIn, tokenOut, amountIn, amountOut);
    }

    /// @notice Send `amount` of `token` to the owner. Works while paused.
    function withdraw(address token, uint256 amount) external onlyOwner nonReentrant {
        IERC20(token).safeTransfer(owner, amount);
        emit Withdrawn(token, owner, amount);
    }

    /// @notice Replace the USDC caps.
    function setPolicy(Policy calldata policy_) external onlyOwner {
        policy = policy_;
        emit PolicySet(policy_.maxTradeUsdc, policy_.dailyCapUsdc, policy_.dailyBridgeCapUsdc);
    }

    /// @notice Rotate the agent key; address(0) revokes it.
    function setAgent(address agent_) external onlyOwner {
        agent = agent_;
        emit AgentSet(agent_);
    }

    /// @notice Add or remove a call target (router / bridge).
    function setAllowedTarget(address target, bool allowed) external onlyOwner {
        allowedTarget[target] = allowed;
        emit AllowedTargetSet(target, allowed);
    }

    /// @notice Add or remove a tradable token.
    function setAllowedToken(address token, bool allowed) external onlyOwner {
        allowedToken[token] = allowed;
        emit AllowedTokenSet(token, allowed);
    }

    /// @notice Stop all agent actions.
    function pause() external onlyOwner {
        paused = true;
        emit Paused();
    }

    /// @notice Resume agent actions.
    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused();
    }

    // ------------------------------------------------------------------ views

    /// @notice Current UTC day index used for cap accounting.
    function currentDay() public view returns (uint256) {
        return block.timestamp / 1 days;
    }

    // ------------------------------------------------------------------ internal

    function _swap(
        address target,
        address spender,
        bytes calldata data,
        address tokenIn,
        uint256 amountIn,
        address tokenOut,
        uint256 minOut
    ) internal returns (uint256 amountOut) {
        if (!allowedTarget[target]) revert TargetNotAllowed(target);
        if (spender == address(0) || (spender != permit2 && !allowedTarget[spender])) {
            revert SpenderNotAllowed(spender);
        }
        if (!allowedToken[tokenIn]) revert TokenNotAllowed(tokenIn);
        if (!allowedToken[tokenOut]) revert TokenNotAllowed(tokenOut);
        if (tokenIn == tokenOut) revert SameToken();

        uint256 balanceBefore = IERC20(tokenOut).balanceOf(address(this));
        bool viaPermit2 = spender == permit2;
        IERC20(tokenIn).forceApprove(spender, amountIn);
        if (viaPermit2) {
            IPermit2(spender).approve(tokenIn, target, SafeCast.toUint160(amountIn), uint48(block.timestamp));
        }

        _call(target, data);

        if (viaPermit2) IPermit2(spender).approve(tokenIn, target, 0, uint48(block.timestamp));
        IERC20(tokenIn).forceApprove(spender, 0);

        amountOut = IERC20(tokenOut).balanceOf(address(this)) - balanceBefore;
        if (amountOut < minOut) revert InsufficientOutput(amountOut, minOut);
    }

    function _spendUsdc(uint256 amount) internal {
        Policy memory p = policy;
        if (amount > p.maxTradeUsdc) revert TradeCapExceeded(amount, p.maxTradeUsdc);
        uint256 day = currentDay();
        uint256 spent = spentUsdcByDay[day] + amount;
        if (spent > p.dailyCapUsdc) revert DailyCapExceeded(spent, p.dailyCapUsdc);
        spentUsdcByDay[day] = spent;
    }

    function _call(address target, bytes calldata data) internal {
        (bool ok, bytes memory ret) = target.call(data);
        if (!ok) revert CallFailed(ret);
    }
}
