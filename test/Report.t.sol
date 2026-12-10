// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {RaincheckPool} from "../src/RaincheckPool.sol";

contract ReportTest is Base {
    uint32 constant D = 8; // a day inside week 1

    function setUp() public override {
        super.setUp();
        _coveredWeek1(mumbai, 4);
    }

    function test_oneSource_isPartial() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 500, 0);
        pool.submitReport(a, _sign(srcAPk, a));
        assertEq(uint8(_status(mumbai, D)), uint8(RaincheckPool.DayStatus.Partial));
    }

    function test_bothAbove_triggers() public {
        _toDayEnd(D);
        _report(mumbai, D, 500, 410);
        assertEq(uint8(_status(mumbai, D)), uint8(RaincheckPool.DayStatus.Triggered));
        (,,,,, uint64 readyAt) = pool.dayInfo(mumbai, D);
        assertEq(readyAt, block.timestamp + 1 hours);
    }

    function test_exactlyAtTrigger_triggers() public {
        _toDayEnd(D);
        _report(mumbai, D, 350, 350);
        assertEq(uint8(_status(mumbai, D)), uint8(RaincheckPool.DayStatus.Triggered));
    }

    function test_justBelow_dry() public {
        _toDayEnd(D);
        _report(mumbai, D, 349, 349);
        assertEq(uint8(_status(mumbai, D)), uint8(RaincheckPool.DayStatus.Dry));
    }

    function test_disagree_disputed() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 2000, 0);
        RaincheckPool.Report memory b = _rep(mumbai, D, 30, 1);
        pool.submitReport(a, _sign(srcAPk, a));
        vm.expectEmit(true, true, false, true);
        emit RaincheckPool.SourcesDisagree(mumbai, D, 2000, 30, 350);
        pool.submitReport(b, _sign(srcBPk, b));
        assertEq(uint8(_status(mumbai, D)), uint8(RaincheckPool.DayStatus.Disputed));
    }

    function test_orderOfSources_irrelevant() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 500, 0);
        RaincheckPool.Report memory b = _rep(mumbai, D, 500, 1);
        pool.submitReport(b, _sign(srcBPk, b));
        pool.submitReport(a, _sign(srcAPk, a));
        assertEq(uint8(_status(mumbai, D)), uint8(RaincheckPool.DayStatus.Triggered));
    }

    function test_noCoverZone_isNoCover() public {
        _toDayEnd(D);
        _report(chennai, D, 900, 900);
        assertEq(uint8(_status(chennai, D)), uint8(RaincheckPool.DayStatus.NoCover));
    }

    function test_revert_wrongSigner() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 500, 0);
        vm.expectRevert(RaincheckPool.BadSigner.selector);
        pool.submitReport(a, _sign(srcBPk, a));
    }

    function test_revert_attackerSigner() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 5000, 0);
        vm.expectRevert(RaincheckPool.BadSigner.selector);
        pool.submitReport(a, _sign(0xBAD, a));
    }

    function test_revert_tamperedValue() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 100, 0);
        bytes memory sig = _sign(srcAPk, a);
        a.rainTenthsMm = 5000;
        vm.expectRevert(RaincheckPool.BadSigner.selector);
        pool.submitReport(a, sig);
    }

    function test_revert_badSource() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 500, 2);
        vm.expectRevert(RaincheckPool.BadSource.selector);
        pool.submitReport(a, _sign(srcAPk, a));
    }

    function test_revert_unknownZone() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(77, D, 500, 0);
        vm.expectRevert(RaincheckPool.ZoneInactive.selector);
        pool.submitReport(a, _sign(srcAPk, a));
    }

    function test_revert_dayNotOver() public {
        vm.warp(pool.dayStart(D) + 12 hours);
        RaincheckPool.Report memory a = _rep(mumbai, D, 500, 0);
        vm.expectRevert(RaincheckPool.DayNotOver.selector);
        pool.submitReport(a, _sign(srcAPk, a));
    }

    function test_revert_tooLate() public {
        vm.warp(pool.dayStart(D + 1) + 2 days + 1);
        RaincheckPool.Report memory a = _rep(mumbai, D, 500, 0);
        vm.expectRevert(RaincheckPool.ReportTooLate.selector);
        pool.submitReport(a, _sign(srcAPk, a));
    }

    function test_revert_sameSourceTwice() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 500, 0);
        bytes memory sig = _sign(srcAPk, a);
        pool.submitReport(a, sig);
        vm.expectRevert(RaincheckPool.AlreadyReported.selector);
        pool.submitReport(a, sig);
    }

    function test_revert_sameSourceChangesMind() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 100, 0);
        pool.submitReport(a, _sign(srcAPk, a));
        RaincheckPool.Report memory a2 = _rep(mumbai, D, 900, 0);
        vm.expectRevert(RaincheckPool.AlreadyReported.selector);
        pool.submitReport(a2, _sign(srcAPk, a2));
    }

    function test_revert_replayOtherDay() public {
        // a signature for day D can't be reused for day D+1
        vm.warp(pool.dayStart(D + 2));
        RaincheckPool.Report memory a = _rep(mumbai, D, 500, 0);
        bytes memory sig = _sign(srcAPk, a);
        a.day = D + 1;
        vm.expectRevert(RaincheckPool.BadSigner.selector);
        pool.submitReport(a, sig);
    }

    function test_revert_replayOtherPool() public {
        // a signature for one pool is useless on another (EIP-712 domain binds the contract)
        RaincheckPool other = new RaincheckPool(usd, GENESIS, DAY, owner, _policy());
        vm.startPrank(owner);
        other.setAttester(0, srcA);
        other.addZone("Mumbai", 0, 0);
        vm.stopPrank();
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 500, 0);
        bytes memory sig = _sign(srcAPk, a);
        vm.expectRevert(RaincheckPool.BadSigner.selector);
        other.submitReport(a, sig);
    }

    function test_anyoneCanRelay() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 500, 0);
        bytes memory sig = _sign(srcAPk, a);
        vm.prank(makeAddr("stranger"));
        pool.submitReport(a, sig);
        (, , bool ra,,,) = pool.dayInfo(mumbai, D);
        assertTrue(ra);
    }

    function test_trigger_setsRainLock() public {
        _toDayEnd(D);
        _report(mumbai, D, 500, 500);
        assertEq(pool.rainLockUntil(mumbai), block.timestamp + 2 days);
    }

    function test_dry_noRainLock() public {
        _toDayEnd(D);
        _report(mumbai, D, 10, 12);
        assertEq(pool.rainLockUntil(mumbai), 0);
    }

    function test_attesterRotation() public {
        uint256 newPk = 0xC0FFEE;
        vm.prank(owner);
        pool.setAttester(0, vm.addr(newPk));
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 500, 0);
        vm.expectRevert(RaincheckPool.BadSigner.selector);
        pool.submitReport(a, _sign(srcAPk, a));
        pool.submitReport(a, _sign(newPk, a));
    }

    function test_obsDate_emitted() public {
        _toDayEnd(D);
        RaincheckPool.Report memory a = _rep(mumbai, D, 500, 0);
        vm.expectEmit(true, true, true, true);
        emit RaincheckPool.ReportAccepted(mumbai, D, 0, 500, 20250701 + D);
        pool.submitReport(a, _sign(srcAPk, a));
    }
}
