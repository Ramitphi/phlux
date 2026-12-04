#!/usr/bin/env bash
# Re-run every WP-04 fork test. Needs Foundry >= 1.8.4 (Base B20 precompiles); tested with 1.10.0.
# Results land in out/raw/<label>.json. Whales are real holders found from recent Transfer logs at
# the time of the spike (2026-12-04); if one has since emptied, pick another holder or set WHALE=0x0
# to fall back to `deal` (which bypasses issuer hooks for the funding step only).
set -euo pipefail
cd "$(dirname "$0")"
# forge-std is not vendored; fetch it on first run.
[ -d lib/forge-std ] || git clone --depth 1 --branch v1.17.0 https://github.com/foundry-rs/forge-std lib/forge-std
ETH=https://ethereum-rpc.publicnode.com
BSC=https://bsc-rpc.publicnode.com
BASE=https://base-rpc.publicnode.com
RH=https://rpc.mainnet.chain.robinhood.com
Z=0x0000000000000000000000000000000000000000

run() { # label rpc token whale [extra forge args]
  echo "== $1"
  LABEL=$1 TOKEN=$3 WHALE=$4 forge test --fork-url "$2" "${@:5}" -vv | grep -E "PASS|FAIL"
}

run googlon-ethereum  $ETH  0xbA47214eDd2bb43099611b208f75E4b42FDcfEDc 0x9642b23ed1e01df1092b92641051881a322f5d4e
run aaplon-ethereum   $ETH  0x14c3abF95Cb9C93a8b82C1CdCB76D72Cb87b2d4c 0x0d0707963952f2fba59dd06f2b425ace40b492fe
run googlon-bsc       $BSC  0x091fc7778e6932d4009b087b191d1ee3bac5729a 0x60cc7d4cdbb7479fd3fd3606265f00cd33dea629
run googlc-base       $BASE 0xb2000000000000000000002D0BA3164cc74f58B7 0x16c70f04c3080a127486cdf5a4c33c066bbf47c3 --hardfork base:Denim
run googl-robinhood-rh $RH  0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3 0x0b5748af9a52e09cd7bb2d66b2318b3b22c21295
run googlon-robinhood-unverified $RH 0x3381a810a40cea0b7f145e341aa53a296ed4093b $Z
