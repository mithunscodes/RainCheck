// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {RaincheckPool} from "../src/RaincheckPool.sol";

contract SettleTest is Base {
    uint32 constant D = 8;
    address[] internal covered;

    function setUp() public override {
        super.setUp();
        covered = _coveredWeek1(mumbai, 4);
    }

    function _trigger(uint32 day) internal {
        _toDayEnd(day);
        _report(mumbai, day, 500, 480);
    }

    function test_settle_paysEveryCoveredRider() public {
        _trigger(D);
        vm.warp(block.timestamp + 1 hours);
        pool.settle(mumbai, D);
        for (uint256 i; i < covered.length; ++i) {
            assertEq(usd.balanceOf(covered[i]), 2_000_000);
        }
        assertEq(uint8(_status(mumbai, D)), uint8(RaincheckPool.DayStatus.Settled));
    }

    function test_settle_uncoveredRiderGetsNothing() public {
        _trigger(D);
        vm.warp(block.timestamp + 1 hours);
        pool.settle(mumbai, D);
        assertEq(usd.balanceOf(ridersM[9]), 0); // enrolled, not covered this week
    }

    function test_settle_releasesLiability() public {
        uint256 l0 = pool.totalLiability();
        _trigger(D);
        vm.warp(block.timestamp + 1 hours);
        pool.settle(mumbai, D);
        assertEq(pool.totalLiability(), l0 - 4 * 2_000_000);
        (, uint128 paid, uint128 liab,,, uint8 events,) = pool.zoneWeeks(mumbai, 1);
        assertEq(paid, 8_000_000);
        assertEq(liab, 8_000_000);
        assertEq(events, 1);
    }

    function test_revert_settle_duringChallenge() public {
        _trigger(D);
        vm.expectRevert(RaincheckPool.ChallengeWindowOpen.selector);
        pool.settle(mumbai, D);
    }

    function test_revert_settle_twice() public {
        _trigger(D);
        vm.warp(block.timestamp + 1 hours);
        pool.settle(mumbai, D);
        vm.expectRevert(RaincheckPool.NotTriggered.selector);
        pool.settle(mumbai, D);
    }

    function test_revert_settle_dryDay() public {
        _toDayEnd(D);
        _report(mumbai, D, 10, 10);
        vm.warp(block.timestamp + 1 hours);
        vm.expectRevert(RaincheckPool.NotTriggered.selector);
        pool.settle(mumbai, D);
    }

    function test_revert_settle_disputed() public {
        _toDayEnd(D);
        _report(mumbai, D, 2000, 10);
        vm.warp(block.timestamp + 1 hours);
        vm.expectRevert(RaincheckPool.NotTriggered.selector);
        pool.settle(mumbai, D);
    }

    function test_revert_settle_partial() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 900, 0);
        pool.submitReport(a, _sign(srcAPk, a));
        vm.warp(block.timestamp + 1 hours);
        vm.expectRevert(RaincheckPool.NotTriggered.selector);
        pool.settle(mumbai, D);
    }

    function test_eventCap_perWeek() public {
        _trigger(8);
        _trigger(9);
        vm.warp(block.timestamp + 1 hours);
        pool.settle(mumbai, 8);
        pool.settle(mumbai, 9);
        _trigger(10);
        vm.warp(block.timestamp + 1 hours);
        vm.expectRevert(RaincheckPool.EventLimitReached.selector);
        pool.settle(mumbai, 10);
        assertEq(pool.zoneLiability(mumbai), 0);
    }

    function test_anyoneCanSettle() public {
        _trigger(D);
        vm.warp(block.timestamp + 1 hours);
        vm.prank(makeAddr("keeper"));
        pool.settle(mumbai, D);
        assertEq(usd.balanceOf(covered[0]), 2_000_000);
    }

    function test_veto_stopsPayout() public {
        _trigger(D);
        vm.prank(guardian);
        pool.veto(mumbai, D, "source A key leaked");
        vm.warp(block.timestamp + 1 hours);
        vm.expectRevert(RaincheckPool.NotTriggered.selector);
        pool.settle(mumbai, D);
        assertEq(uint8(_status(mumbai, D)), uint8(RaincheckPool.DayStatus.Vetoed));
    }

    function test_revert_veto_afterWindow() public {
        _trigger(D);
        vm.warp(block.timestamp + 1 hours);
        vm.prank(guardian);
        vm.expectRevert(RaincheckPool.ChallengeWindowOver.selector);
        pool.veto(mumbai, D, "late");
    }

    function test_revert_veto_notGuardian() public {
        _trigger(D);
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.NotGuardian.selector);
        pool.veto(mumbai, D, "agent tries to block payouts");
    }

    function test_revert_veto_dryDay() public {
        _toDayEnd(D);
        _report(mumbai, D, 10, 10);
        vm.prank(guardian);
        vm.expectRevert(RaincheckPool.NotTriggered.selector);
        pool.veto(mumbai, D, "x");
    }

    function test_blacklistedRider_doesNotBlockOthers() public {
        usd.setBlacklisted(covered[1], true);
        _trigger(D);
        vm.warp(block.timestamp + 1 hours);
        pool.settle(mumbai, D);
        assertEq(usd.balanceOf(covered[0]), 2_000_000);
        assertEq(usd.balanceOf(covered[2]), 2_000_000);
        assertEq(pool.owed(covered[1]), 2_000_000);
        assertEq(pool.totalOwed(), 2_000_000);
    }

    function test_owed_claimToNewAddress() public {
        usd.setBlacklisted(covered[1], true);
        _trigger(D);
        vm.warp(block.timestamp + 1 hours);
        pool.settle(mumbai, D);
        address fresh = makeAddr("fresh");
        vm.prank(covered[1]);
        pool.claimOwed(fresh);
        assertEq(usd.balanceOf(fresh), 2_000_000);
        assertEq(pool.owed(covered[1]), 0);
        assertEq(pool.totalOwed(), 0);
    }

    function test_revert_claimOwed_nothing() public {
        vm.prank(covered[0]);
        vm.expectRevert(RaincheckPool.NothingOwed.selector);
        pool.claimOwed(covered[0]);
    }

    function test_owedExcludedFromReserves() public {
        usd.setBlacklisted(covered[1], true);
        _trigger(D);
        vm.warp(block.timestamp + 1 hours);
        uint256 r0 = pool.reserves();
        pool.settle(mumbai, D);
        assertEq(pool.reserves(), r0 - 4 * 2_000_000);
    }

    function test_settledRain_paysWithinOneTx() public {
        _trigger(D);
        vm.warp(block.timestamp + 1 hours);
        vm.recordLogs();
        pool.settle(mumbai, D);
        assertEq(vm.getRecordedLogs().length, 4 * 2 + 1); // 4 Transfer + 4 RiderPaid + EventSettled
    }

    function test_settle_afterPause_stillPays() public {
        _trigger(D);
        vm.prank(guardian);
        pool.pause();
        vm.warp(block.timestamp + 1 hours);
        pool.settle(mumbai, D);
        assertEq(usd.balanceOf(covered[0]), 2_000_000);
    }

    function test_settle_afterRevoke_stillPays() public {
        _trigger(D);
        vm.prank(owner);
        pool.revokeUnderwriter();
        vm.warp(block.timestamp + 1 hours);
        pool.settle(mumbai, D);
        assertEq(usd.balanceOf(covered[0]), 2_000_000);
    }

    function test_triggerOutsideCoveredWeek_noCover() public {
        _toDayEnd(15); // week 2: nothing sold
        _report(mumbai, 15, 900, 900);
        assertEq(uint8(_status(mumbai, 15)), uint8(RaincheckPool.DayStatus.NoCover));
    }
}
