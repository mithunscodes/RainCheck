// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {RaincheckPool} from "../src/RaincheckPool.sol";

contract QuoteTest is Base {
    function test_postQuote_stores_and_emits() public {
        _quote(mumbai, 1);
        (uint128 prem, uint128 pay, uint32 trig, uint8 maxEv, uint64 exp, uint16 rate, bool exists) =
            pool.quotes(mumbai, 1);
        assertEq(prem, 400_000);
        assertEq(pay, 2_000_000);
        assertEq(trig, 350);
        assertEq(maxEv, 2);
        assertEq(exp, _expiry(1));
        assertEq(rate, 1000);
        assertTrue(exists);
        assertEq(pool.lastRateBps(mumbai), 1000);
    }

    function test_postQuote_emits_rationale() public {
        vm.expectEmit(true, true, false, true);
        emit RaincheckPool.QuotePosted(
            mumbai, 1, 400_000, 2_000_000, 350, 2, 1000, _expiry(1), "IMD orange alert, ensemble p=0.22"
        );
        vm.prank(uw);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 2, _expiry(1), "IMD orange alert, ensemble p=0.22");
    }

    function test_revert_notUnderwriter() public {
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.NotUnderwriter.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 2, _expiry(1), "");
    }

    function test_revert_randomCaller() public {
        vm.prank(makeAddr("attacker"));
        vm.expectRevert(RaincheckPool.NotUnderwriter.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 2, _expiry(1), "");
    }

    function test_revert_underwriterExpired() public {
        vm.warp(GENESIS + 30 days);
        uint64 e = uint64(block.timestamp + 1 days);
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.UnderwriterExpired.selector);
        pool.postQuote(mumbai, 6, 400_000, 2_000_000, 350, 2, e, "");
    }

    function test_revert_afterRevoke() public {
        vm.prank(guardian);
        pool.revokeUnderwriter();
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.NotUnderwriter.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 2, _expiry(1), "");
    }

    function test_revert_paused() public {
        vm.prank(guardian);
        pool.pause();
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.SalesPaused.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 2, _expiry(1), "");
    }

    function test_revert_unknownZone() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.ZoneInactive.selector);
        pool.postQuote(99, 1, 400_000, 2_000_000, 350, 2, _expiry(1), "");
    }

    function test_revert_inactiveZone() public {
        vm.prank(owner);
        pool.setZoneActive(mumbai, false);
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.ZoneInactive.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 2, _expiry(1), "");
    }

    function test_revert_currentWeek_saleClosed() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.SaleWindowClosed.selector);
        pool.postQuote(mumbai, 0, 400_000, 2_000_000, 350, 2, uint64(block.timestamp + 1), "");
    }

    function test_revert_insideCutoff() public {
        vm.warp(pool.weekStart(1) - 1 days + 1);
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.SaleWindowClosed.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 2, uint64(block.timestamp + 1), "");
    }

    function test_revert_payoutZero() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.PayoutTooHigh.selector);
        pool.postQuote(mumbai, 1, 400_000, 0, 350, 2, _expiry(1), "");
    }

    function test_revert_payoutTooHigh() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.PayoutTooHigh.selector);
        pool.postQuote(mumbai, 1, 4_000_000, 5_000_001, 350, 2, _expiry(1), "");
    }

    function test_payoutAtCap_ok() public {
        _quote(mumbai, 1, 1_000_000, 5_000_000, 350, 2);
        (, uint128 pay,,,,,) = pool.quotes(mumbai, 1);
        assertEq(pay, 5_000_000);
    }

    function test_revert_triggerTooLow() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.TriggerOutOfBand.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 99, 2, _expiry(1), "");
    }

    function test_revert_triggerTooHigh() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.TriggerOutOfBand.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 1501, 2, _expiry(1), "");
    }

    function test_revert_maxEventsZero() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.BadMaxEvents.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 0, _expiry(1), "");
    }

    function test_revert_maxEventsTooMany() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.BadMaxEvents.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 4, _expiry(1), "");
    }

    function test_revert_expiryInPast() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.BadExpiry.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 2, uint64(block.timestamp), "");
    }

    function test_revert_expiryTooLong() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.BadExpiry.selector);
        pool.postQuote(mumbai, 3, 400_000, 2_000_000, 350, 2, uint64(block.timestamp + 6 days + 1), "");
    }

    function test_revert_expiryInsideCutoff() public {
        uint64 e = uint64(pool.weekStart(1) - 1 days + 1);
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.BadExpiry.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 2, e, "");
    }

    function test_revert_rateBelowFloor() public {
        // 0.10 / 4.00 = 250 bps < 300
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.RateBelowFloor.selector);
        pool.postQuote(mumbai, 1, 100_000, 2_000_000, 350, 2, _expiry(1), "");
    }

    function test_rateAtFloor_ok() public {
        _quote(mumbai, 1, 120_000, 2_000_000, 350, 2); // 300 bps
        assertEq(pool.lastRateBps(mumbai), 300);
    }

    function test_revert_rateAboveCeiling() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.RateAboveCeiling.selector);
        pool.postQuote(mumbai, 1, 1_604_000, 2_000_000, 350, 2, _expiry(1), "");
    }

    function test_rateAtCeiling_ok() public {
        _quote(mumbai, 1, 1_600_000, 2_000_000, 350, 2); // 4000 bps
        assertEq(pool.lastRateBps(mumbai), 4000);
    }

    function test_revert_rateJumpUp() public {
        _quote(mumbai, 1); // 1000 bps
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.RateMovedTooFast.selector);
        pool.postQuote(mumbai, 2, 504_000, 2_000_000, 350, 2, _expiry(2), ""); // 1260 bps > 1250
    }

    function test_revert_rateDropDown() public {
        _quote(mumbai, 1);
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.RateMovedTooFast.selector);
        pool.postQuote(mumbai, 2, 296_000, 2_000_000, 350, 2, _expiry(2), ""); // 740 bps < 750
    }

    function test_rateStep_edges_ok() public {
        _quote(mumbai, 1);
        _quote(mumbai, 2, 500_000, 2_000_000, 350, 2); // 1250 exactly
        assertEq(pool.lastRateBps(mumbai), 1250);
    }

    function test_rateStep_isPerZone() public {
        _quote(mumbai, 1); // 1000
        _quote(chennai, 1, 1_200_000, 2_000_000, 350, 2); // 3000, first quote in Chennai, no step limit
        assertEq(pool.lastRateBps(chennai), 3000);
    }

    function test_requote_beforeSales_ok() public {
        _quote(mumbai, 1);
        _quote(mumbai, 1, 440_000, 2_000_000, 350, 2);
        (uint128 prem,,,,,,) = pool.quotes(mumbai, 1);
        assertEq(prem, 440_000);
    }

    function test_revert_requote_afterSales() public {
        _coveredWeek1(mumbai, 2);
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.QuoteLocked.selector);
        pool.postQuote(mumbai, 1, 440_000, 2_000_000, 350, 2, _expiry(1), "");
    }

    function test_revert_rationaleTooLong() public {
        bytes memory long = new bytes(601);
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.RationaleTooLong.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 2, _expiry(1), string(long));
    }

    function test_checkQuote_matchesRevert() public view {
        bytes4 e = pool.checkQuote(uw, mumbai, 1, 100_000, 2_000_000, 350, 2, _expiry(1));
        assertEq(e, RaincheckPool.RateBelowFloor.selector);
        bytes4 ok = pool.checkQuote(uw, mumbai, 1, 400_000, 2_000_000, 350, 2, _expiry(1));
        assertEq(ok, bytes4(0));
    }

    function test_revert_rainLocked() public {
        // heavy rain confirmed in Mumbai on day 0 (no cover) locks new quotes for 2 days
        _toDayEnd(0);
        _report(mumbai, 0, 600, 620);
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.RainLocked.selector);
        pool.postQuote(mumbai, 2, 400_000, 2_000_000, 350, 2, _expiry(2), "");
    }

    function test_rainLock_expires() public {
        _toDayEnd(0);
        _report(mumbai, 0, 600, 620);
        vm.warp(block.timestamp + 2 days);
        _quote(mumbai, 2);
        assertTrue(pool.lastRateBps(mumbai) > 0);
    }

    function test_rainLock_otherZoneUnaffected() public {
        _toDayEnd(0);
        _report(mumbai, 0, 600, 620);
        _quote(chennai, 2);
        assertEq(pool.lastRateBps(chennai), 1000);
    }

    function test_newUnderwriterKey_works() public {
        uint256 pk2 = 0xB0B;
        vm.prank(owner);
        pool.setUnderwriter(vm.addr(pk2), uint64(block.timestamp + 1 days), uwPayee);
        vm.prank(vm.addr(pk2));
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 2, _expiry(1), "");
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.NotUnderwriter.selector);
        pool.postQuote(mumbai, 1, 400_000, 2_000_000, 350, 2, _expiry(1), "");
    }
}
