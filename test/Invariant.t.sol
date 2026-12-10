// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Base} from "./Base.t.sol";
import {RaincheckPool} from "../src/RaincheckPool.sol";
import {MockUSD} from "./mocks/MockUSD.sol";

/// @notice Drives the pool through random quotes, sales, rain, payouts, week closes, withdrawals and attacks.
contract Handler is Test {
    RaincheckPool internal pool;
    MockUSD internal usd;
    address internal owner;
    address internal guardian;
    address internal uw;
    uint256 internal srcAPk;
    uint256 internal srcBPk;
    address[] internal riders;
    address internal buyer = makeAddr("buyer");

    uint256 public settled;
    uint256 public attacksRefused;

    constructor(
        RaincheckPool p,
        MockUSD u,
        address o,
        address g,
        address w,
        uint256 a,
        uint256 b,
        address[] memory rs
    ) {
        pool = p;
        usd = u;
        owner = o;
        guardian = g;
        uw = w;
        srcAPk = a;
        srcBPk = b;
        riders = rs;
        usd.mint(buyer, 1_000_000e6);
        vm.prank(buyer);
        usd.approve(address(pool), type(uint256).max);
    }

    function _zone(uint256 s) internal pure returns (uint32) {
        return uint32(s % 2);
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1 hours, 3 days));
    }

    function quote(uint256 z, uint256 premium, uint256 payout, uint256 maxEv, uint256 weekAhead) external {
        uint32 zone = _zone(z);
        uint32 week = pool.currentDay() / 7 + uint32(bound(weekAhead, 1, 2));
        payout = bound(payout, 1, 5e6);
        maxEv = bound(maxEv, 1, 3);
        premium = bound(premium, 0, payout * maxEv);
        uint256 ws = pool.weekStart(week);
        if (ws < block.timestamp + 1 days + 1) return;
        uint256 exp = ws - 1 days;
        if (exp > block.timestamp + 6 days) exp = block.timestamp + 6 days;
        vm.prank(uw);
        try pool.postQuote(zone, week, uint128(premium), uint128(payout), 350, uint8(maxEv), uint64(exp), "h") {} catch {}
    }

    function buy(uint256 z, uint256 n, uint256 weekAhead) external {
        uint32 zone = _zone(z);
        uint32 week = pool.currentDay() / 7 + uint32(bound(weekAhead, 1, 2));
        n = bound(n, 1, 5);
        address[] memory r = new address[](n);
        uint256 off = uint256(zone) * 5;
        for (uint256 i; i < n; ++i) {
            r[i] = riders[off + i];
        }
        vm.prank(buyer);
        try pool.buyCoverFrom(zone, week, r) {} catch {}
    }

    function report(uint256 z, uint256 back, uint256 rainA, uint256 rainB) external {
        uint32 zone = _zone(z);
        uint32 today = pool.currentDay();
        if (today == 0) return;
        uint32 day = today - 1 - uint32(bound(back, 0, today - 1 > 1 ? 1 : 0));
        rainA = bound(rainA, 0, 1200);
        rainB = bound(rainB, 0, 1200);
        _submit(zone, day, uint32(rainA), 0, srcAPk);
        _submit(zone, day, uint32(rainB), 1, srcBPk);
    }

    function _submit(uint32 zone, uint32 day, uint32 rain, uint8 src, uint256 pk) internal {
        RaincheckPool.Report memory rep =
            RaincheckPool.Report({zoneId: zone, day: day, rainTenthsMm: rain, obsDate: 0, source: src});
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, pool.reportDigest(rep));
        try pool.submitReport(rep, abi.encodePacked(r, s, v)) {} catch {}
    }

    function settle(uint256 z, uint256 back) external {
        uint32 zone = _zone(z);
        uint32 today = pool.currentDay();
        if (today == 0) return;
        uint32 day = today - 1 - uint32(bound(back, 0, today > 3 ? 3 : today - 1));
        try pool.settle(zone, day) {
            ++settled;
        } catch {}
    }

    function close(uint256 z, uint256 back) external {
        uint32 zone = _zone(z);
        uint32 w = pool.currentDay() / 7;
        if (w == 0) return;
        uint32 week = w - 1 - uint32(bound(back, 0, w > 1 ? 1 : 0));
        try pool.closeWeek(zone, week) {} catch {}
    }

    function withdraw(uint256 amt) external {
        amt = bound(amt, 0, 500e6);
        vm.prank(owner);
        try pool.withdrawReserves(owner, amt) {} catch {}
    }

    function fund(uint256 amt) external {
        amt = bound(amt, 1, 50e6);
        vm.prank(buyer);
        pool.fund(amt);
    }

    /// a hijacked underwriter throws garbage quotes at the pool
    function attackQuote(uint256 premium, uint256 payout, uint256 trig) external {
        uint32 week = pool.currentDay() / 7 + 1;
        vm.prank(uw);
        try pool.postQuote(
            0, week, uint128(bound(premium, 0, 10)), uint128(bound(payout, 5e6 + 1, 1e12)), uint32(trig), 3, 0, "x"
        ) {} catch {
            ++attacksRefused;
        }
    }
}

contract InvariantTest is Base {
    Handler internal handler;

    function setUp() public override {
        super.setUp();
        vm.prank(owner);
        pool.setUnderwriter(uw, GENESIS + 3650 days, uwPayee);
        address[] memory rs = new address[](10);
        for (uint256 i; i < 5; ++i) {
            rs[i] = ridersM[i];
            rs[5 + i] = ridersC[i];
        }
        handler = new Handler(pool, usd, owner, guardian, uw, srcAPk, srcBPk, rs);
        targetContract(address(handler));
    }

    /// I1: every promise is fully backed.
    function invariant_liabilityBacked() public view {
        assertLe(pool.totalLiability(), pool.reserves());
    }

    /// I2: zone liabilities add up to the total.
    function invariant_zoneSum() public view {
        assertEq(pool.zoneLiability(0) + pool.zoneLiability(1), pool.totalLiability());
    }

    /// I3: the pool always holds at least the bond plus money owed to riders.
    function invariant_balanceCoversHeld() public view {
        assertGe(usd.balanceOf(address(pool)), pool.bond() + pool.totalOwed());
    }

    /// I4: the AI underwriter never receives money.
    function invariant_agentHoldsNothing() public view {
        assertEq(usd.balanceOf(uw), 0);
    }

    /// I5: the last accepted price is always inside the band.
    function invariant_rateInBand() public view {
        for (uint32 z; z < 2; ++z) {
            uint16 r = pool.lastRateBps(z);
            if (r != 0) {
                assertGe(r, 300);
                assertLe(r, 4000);
            }
        }
    }

    /// I6: no rider is ever left unpaid when caps are on.
    function invariant_noUnpaidRiders() public view {
        uint32 w = pool.currentDay() / 7 + 2;
        for (uint32 z; z < 2; ++z) {
            for (uint32 i; i <= w; ++i) {
                (,,, uint128 unpaid,,,) = pool.zoneWeeks(z, i);
                assertEq(unpaid, 0);
            }
        }
    }

    /// I7: the hijacked-underwriter calls never get through.
    function invariant_attackQuotesNeverAccepted() public view {
        uint32 w = pool.currentDay() / 7 + 2;
        for (uint32 i; i <= w; ++i) {
            (, uint128 payout,,,,,) = pool.quotes(0, i);
            assertLe(payout, 5e6);
        }
    }
}
