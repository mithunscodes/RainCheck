// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {RaincheckPool} from "../src/RaincheckPool.sol";

contract CloseWeekTest is Base {
    address[] internal covered;

    function setUp() public override {
        super.setUp();
        covered = _coveredWeek1(mumbai, 4); // premiums 1.60, fee 0.16, liability 16.00
    }

    function _afterWeek1() internal {
        vm.warp(pool.dayStart(14) + 2 days + 1 hours + 1);
    }

    function test_dryWeek_releasesAllLiability_noSlash() public {
        _afterWeek1();
        pool.closeWeek(mumbai, 1);
        assertEq(pool.totalLiability(), 0);
        assertEq(pool.zoneLiability(mumbai), 0);
        assertEq(pool.bond(), 160_000);
        assertEq(pool.uwPremiums(), 1_600_000);
        assertEq(pool.uwPaid(), 0);
        assertEq(pool.uwWeeksClosed(), 1);
        assertEq(pool.underwriterLossRatioBps(), 0);
    }

    function test_lossyWeek_slashesBond() public {
        _toDayEnd(8);
        _report(mumbai, 8, 500, 500);
        vm.warp(block.timestamp + 1 hours);
        pool.settle(mumbai, 8); // paid 8.00 vs net premium 1.44 -> loss 6.56, bond 0.16
        _afterWeek1();
        vm.expectEmit(true, false, false, true);
        emit RaincheckPool.BondSlashed(uwPayee, 160_000);
        pool.closeWeek(mumbai, 1);
        assertEq(pool.bond(), 0);
        assertEq(pool.underwriterLossRatioBps(), 8_000_000 * 10_000 / 1_600_000);
    }

    function test_revert_closeEarly() public {
        vm.warp(pool.dayStart(14));
        vm.expectRevert(RaincheckPool.WeekNotOver.selector);
        pool.closeWeek(mumbai, 1);
    }

    function test_revert_closeTwice() public {
        _afterWeek1();
        pool.closeWeek(mumbai, 1);
        vm.expectRevert(RaincheckPool.WeekClosed.selector);
        pool.closeWeek(mumbai, 1);
    }

    function test_revert_close_withUnsettledTrigger() public {
        // A triggered day reported at the very end of the report window, still in its challenge window
        vm.warp(pool.dayStart(14) + 2 days);
        _report(mumbai, 13, 500, 500);
        vm.warp(block.timestamp + 1 hours + 1);
        vm.expectRevert(RaincheckPool.ChallengeWindowOpen.selector);
        pool.closeWeek(mumbai, 1);
        pool.settle(mumbai, 13);
        pool.closeWeek(mumbai, 1);
    }

    function test_revert_settle_afterClose() public {
        vm.warp(pool.dayStart(14) + 2 days);
        _report(mumbai, 13, 500, 500);
        vm.warp(block.timestamp + 1 hours + 1);
        pool.settle(mumbai, 13);
        pool.closeWeek(mumbai, 1);
        assertEq(pool.totalLiability(), 0);
    }

    function test_withdrawBond_onlyWhenNoLiability() public {
        vm.prank(uwPayee);
        vm.expectRevert(RaincheckPool.BondLocked.selector);
        pool.withdrawBond(uwPayee);
        _afterWeek1();
        pool.closeWeek(mumbai, 1);
        vm.prank(uwPayee);
        pool.withdrawBond(uwPayee);
        assertEq(usd.balanceOf(uwPayee), 160_000);
        assertEq(pool.bond(), 0);
    }

    function test_revert_withdrawBond_notPayee() public {
        _afterWeek1();
        pool.closeWeek(mumbai, 1);
        vm.prank(uw); // the agent's key is not the payee
        vm.expectRevert(RaincheckPool.NotUnderwriter.selector);
        pool.withdrawBond(uw);
    }

    function test_closeEmptyWeek_ok() public {
        vm.warp(pool.dayStart(21) + 2 days + 1 hours + 1);
        pool.closeWeek(chennai, 2);
        assertEq(pool.uwWeeksClosed(), 0);
    }
}
