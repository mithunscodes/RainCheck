// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {RaincheckPool} from "../src/RaincheckPool.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Deploys the live RainCheck pool on Aevum with real UTC days.
///   forge script script/Deploy.s.sol --rpc-url aevum --broadcast --legacy
/// Env: DEPLOYER_PK, UNDERWRITER, SOURCE_A, SOURCE_B, GUARDIAN, RIDERS (comma-separated addresses),
///      optional GENESIS (unix seconds, default: the UTC midnight starting the current week so that
///      week 1 starts at the next UTC midnight), SALE_CUTOFF (seconds, default 6 h).
contract Deploy is Script {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function run() external returns (RaincheckPool pool) {
        uint256 pk = vm.envUint("DEPLOYER_PK");
        address deployer = vm.addr(pk);
        uint256 nextMidnight = (block.timestamp / 1 days + 1) * 1 days;
        uint64 genesis = uint64(vm.envOr("GENESIS", nextMidnight - 7 days));

        RaincheckPool.Policy memory p = RaincheckPool.Policy({
            minRateBps: 300, // 3% of the most a rider can be paid in a week
            maxRateBps: 4000, // 40%
            maxRateStepBps: 2500, // price moves at most 25% week to week
            solvencyBps: 10_000, // fully backed: every promise has money behind it
            zoneCapBps: 6000, // at most 60% of the pool on one city
            saleCutoff: uint32(vm.envOr("SALE_CUTOFF", uint256(6 hours))),
            rainLock: 2 days,
            challengeWindow: 1 hours,
            reportWindow: 4 days, // NASA POWER publishes with a lag of 1-3 days
            quoteMaxLife: 6 days,
            minTriggerTenthsMm: 100, // 10 mm
            maxTriggerTenthsMm: 1500, // 150 mm
            maxEventsPerWeek: 3,
            maxRidersPerCover: 50,
            underwriterFeeBps: 1000,
            maxPayoutPerEvent: 50_000 // 0.05 tUSD8 (testnet scale; faucet gives 1 a day)
        });

        vm.startBroadcast(pk);
        pool = new RaincheckPool(IERC20(TUSD8), genesis, 1 days, deployer, p);
        pool.setGuardian(vm.envOr("GUARDIAN", deployer));
        pool.setAttester(0, vm.envAddress("SOURCE_A"));
        pool.setAttester(1, vm.envAddress("SOURCE_B"));
        pool.setUnderwriter(vm.envAddress("UNDERWRITER"), uint64(block.timestamp + 30 days), deployer);
        uint32 chennai = pool.addZone("Chennai", 130827, 802707);
        uint32 jakarta = pool.addZone("Jakarta", -62088, 1068456);
        uint32 mumbai = pool.addZone("Mumbai", 190760, 728777);
        address[] memory riders = vm.envOr("RIDERS", ",", new address[](0));
        if (riders.length > 0) {
            pool.enroll(chennai, riders);
            pool.enroll(jakarta, riders);
            pool.enroll(mumbai, riders);
        }
        vm.stopBroadcast();

        console2.log("RaincheckPool", address(pool));
        console2.log("genesis", genesis);
        console2.log("week 1 starts", uint256(genesis) + 7 days);
    }
}
