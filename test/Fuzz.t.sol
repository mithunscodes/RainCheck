// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {RaincheckPool} from "../src/RaincheckPool.sol";

contract FuzzTest is Base {
    /// The free check and the real call always agree.
    function testFuzz_checkQuote_matchesPostQuote(uint128 premium, uint128 payout, uint32 trig, uint8 maxEv) public {
        premium = uint128(bound(premium, 0, 100 * ONE));
        payout = uint128(bound(payout, 0, 10 * ONE));
        trig = uint32(bound(trig, 0, 3000));
        maxEv = uint8(bound(maxEv, 0, 8));
        uint64 exp = _expiry(1);
        bytes4 expected = pool.checkQuote(uw, mumbai, 1, premium, payout, trig, maxEv, exp);
        vm.prank(uw);
        try pool.postQuote(mumbai, 1, premium, payout, trig, maxEv, exp, "") {
            assertEq(expected, bytes4(0));
        } catch (bytes memory err) {
            assertEq(bytes4(err), expected);
        }
    }

    /// Any accepted quote is inside the policy's price band.
    function testFuzz_acceptedQuote_inBand(uint128 premium, uint128 payout, uint8 maxEv) public {
        payout = uint128(bound(payout, 1, 5 * ONE));
        maxEv = uint8(bound(maxEv, 1, 3));
        premium = uint128(bound(premium, 0, uint256(payout) * maxEv));
        vm.prank(uw);
        try pool.postQuote(mumbai, 1, premium, payout, 350, maxEv, _expiry(1), "") {
            uint16 rate = pool.lastRateBps(mumbai);
            assertGe(rate, 300);
            assertLe(rate, 4000);
        } catch {}
    }

    /// Whatever the agent quotes and the platform buys, liability never exceeds reserves.
    function testFuzz_buy_neverBreaksSolvency(uint128 payout, uint8 maxEv, uint8 n) public {
        payout = uint128(bound(payout, 1, 5 * ONE));
        maxEv = uint8(bound(maxEv, 1, 3));
        n = uint8(bound(n, 1, 10));
        uint128 premium = uint128(uint256(payout) * maxEv / 10); // 1000 bps
        if (premium == 0) return;
        vm.prank(uw);
        try pool.postQuote(mumbai, 1, premium, payout, 350, maxEv, _expiry(1), "") {} catch { return; }
        address[] memory r = _riders(ridersM, n);
        vm.startPrank(payer);
        usd.approve(address(pool), type(uint256).max);
        try pool.buyCoverFrom(mumbai, 1, r) {} catch {}
        vm.stopPrank();
        assertLe(pool.totalLiability(), pool.reserves());
        assertLe(pool.zoneLiability(mumbai) * 10_000, pool.reserves() * 6000);
    }

    /// Day status follows the two readings and the trigger exactly.
    function testFuzz_dayStatus(uint32 a, uint32 b) public {
        a = uint32(bound(a, 0, 5000));
        b = uint32(bound(b, 0, 5000));
        _coveredWeek1(mumbai, 2);
        _toDayEnd(8);
        _report(mumbai, 8, a, b);
        RaincheckPool.DayStatus st = _status(mumbai, 8);
        bool ha = a >= 350;
        bool hb = b >= 350;
        if (ha && hb) assertEq(uint8(st), uint8(RaincheckPool.DayStatus.Triggered));
        else if (ha || hb) assertEq(uint8(st), uint8(RaincheckPool.DayStatus.Disputed));
        else assertEq(uint8(st), uint8(RaincheckPool.DayStatus.Dry));
    }

    /// Money is conserved through a full week: payer + riders + pool + owner + bond add up.
    function testFuzz_conservation(uint8 n, uint32 rain) public {
        n = uint8(bound(n, 1, 10));
        rain = uint32(bound(rain, 0, 2000));
        uint256 total0 = usd.totalSupply();
        address[] memory r = _coveredWeek1(mumbai, n);
        _toDayEnd(9);
        _report(mumbai, 9, rain, rain);
        vm.warp(block.timestamp + 1 hours);
        if (rain >= 350) pool.settle(mumbai, 9);
        uint256 riders;
        for (uint256 i; i < r.length; ++i) {
            riders += usd.balanceOf(r[i]);
        }
        assertEq(usd.totalSupply(), total0);
        assertEq(
            usd.balanceOf(address(pool)) + usd.balanceOf(payer) + usd.balanceOf(owner) + riders, total0
        );
        if (rain >= 350) assertEq(riders, uint256(n) * 2_000_000);
        else assertEq(riders, 0);
    }

    /// Withdrawals can never take the pool below its promises.
    function testFuzz_withdraw_keepsSolvency(uint8 n, uint256 amt) public {
        n = uint8(bound(n, 1, 10));
        _coveredWeek1(mumbai, n);
        amt = bound(amt, 0, 300 * ONE);
        vm.prank(owner);
        try pool.withdrawReserves(owner, amt) {} catch {}
        assertLe(pool.totalLiability(), pool.reserves());
    }

    /// Reports from any key other than the two attesters are refused.
    function testFuzz_randomSigner_refused(uint256 pk, uint32 rain) public {
        pk = bound(pk, 1, 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364140);
        vm.assume(pk != srcAPk && pk != srcBPk);
        _toDayEnd(3);
        RaincheckPool.Report memory a = _rep(mumbai, 3, rain, 0);
        bytes memory sig = _sign(pk, a);
        vm.expectRevert(RaincheckPool.BadSigner.selector);
        pool.submitReport(a, sig);
    }

    /// The price speed limit holds for every pair of consecutive quotes.
    function testFuzz_rateStep(uint16 r1, uint16 r2) public {
        r1 = uint16(bound(r1, 300, 4000));
        r2 = uint16(bound(r2, 300, 4000));
        uint128 payout = 2_000_000;
        _quote(mumbai, 1, uint128(uint256(r1) * 4_000_000 / 10_000), payout, 350, 2);
        uint16 got1 = pool.lastRateBps(mumbai);
        vm.prank(uw);
        try pool.postQuote(mumbai, 2, uint128(uint256(r2) * 4_000_000 / 10_000), payout, 350, 2, _expiry(2), "") {
            uint16 got2 = pool.lastRateBps(mumbai);
            assertLe(uint256(got2), uint256(got1) * 12_500 / 10_000);
            assertGe(uint256(got2), uint256(got1) * 7_500 / 10_000);
        } catch (bytes memory err) {
            assertEq(bytes4(err), RaincheckPool.RateMovedTooFast.selector);
        }
    }
}
