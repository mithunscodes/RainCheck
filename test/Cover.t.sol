// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {RaincheckPool} from "../src/RaincheckPool.sol";

contract CoverTest is Base {
    function test_buy_takesPremium_recordsLiability() public {
        uint256 before = usd.balanceOf(payer);
        address[] memory r = _coveredWeek1(mumbai, 5);
        assertEq(before - usd.balanceOf(payer), 5 * 400_000);
        (uint128 prem,, uint128 liab,, uint32 riders,,) = pool.zoneWeeks(mumbai, 1);
        assertEq(prem, 2_000_000);
        assertEq(liab, 5 * 2_000_000 * 2);
        assertEq(riders, 5);
        assertEq(pool.totalLiability(), 20_000_000);
        assertEq(pool.zoneLiability(mumbai), 20_000_000);
        for (uint256 i; i < r.length; ++i) {
            assertTrue(pool.isCovered(mumbai, 1, r[i]));
        }
        assertEq(pool.coveredRiders(mumbai, 1).length, 5);
    }

    function test_buy_creditsUnderwriterBond() public {
        _coveredWeek1(mumbai, 5);
        assertEq(pool.bond(), 200_000); // 10% of 2.00
    }

    function test_reserves_excludeBond() public {
        uint256 r0 = pool.reserves();
        _coveredWeek1(mumbai, 5);
        assertEq(pool.reserves(), r0 + 2_000_000 - 200_000);
    }

    function test_relayerPaysNothing() public {
        uint256 b = usd.balanceOf(relayer);
        _coveredWeek1(mumbai, 3);
        assertEq(usd.balanceOf(relayer), b);
    }

    function test_buyCoverFrom_transferFrom() public {
        _quote(mumbai, 1);
        address[] memory r = _riders(ridersM, 2);
        vm.startPrank(payer);
        usd.approve(address(pool), type(uint256).max);
        pool.buyCoverFrom(mumbai, 1, r);
        vm.stopPrank();
        (, , , , uint32 riders,,) = pool.zoneWeeks(mumbai, 1);
        assertEq(riders, 2);
    }

    function test_buy_twoBatches_sameWeek() public {
        _quote(mumbai, 1);
        address[] memory a = new address[](2);
        a[0] = ridersM[0];
        a[1] = ridersM[1];
        address[] memory b = new address[](2);
        b[0] = ridersM[2];
        b[1] = ridersM[3];
        _buy(mumbai, 1, a);
        _buy(mumbai, 1, b);
        (, , , , uint32 riders,,) = pool.zoneWeeks(mumbai, 1);
        assertEq(riders, 4);
    }

    function test_revert_noQuote() public {
        address[] memory r = _riders(ridersM, 1);
        vm.expectRevert(RaincheckPool.NoQuote.selector);
        pool.buyCoverFrom(mumbai, 1, r);
    }

    function test_revert_quoteExpired() public {
        _quote(mumbai, 1);
        vm.warp(_expiry(1));
        address[] memory r = _riders(ridersM, 1);
        vm.expectRevert(RaincheckPool.QuoteExpired.selector);
        pool.buyCoverFrom(mumbai, 1, r);
    }

    function test_revert_paused() public {
        _quote(mumbai, 1);
        vm.prank(guardian);
        pool.pause();
        address[] memory r = _riders(ridersM, 1);
        vm.expectRevert(RaincheckPool.SalesPaused.selector);
        pool.buyCoverFrom(mumbai, 1, r);
    }

    function test_revert_inactiveZone() public {
        _quote(mumbai, 1);
        vm.prank(owner);
        pool.setZoneActive(mumbai, false);
        address[] memory r = _riders(ridersM, 1);
        vm.expectRevert(RaincheckPool.ZoneInactive.selector);
        pool.buyCoverFrom(mumbai, 1, r);
    }

    function test_revert_noRiders() public {
        _quote(mumbai, 1);
        address[] memory r = new address[](0);
        vm.expectRevert(RaincheckPool.NoRiders.selector);
        pool.buyCoverFrom(mumbai, 1, r);
    }

    function test_revert_tooManyRiders() public {
        _quote(mumbai, 1);
        address[] memory r = new address[](51);
        vm.expectRevert(RaincheckPool.TooManyRiders.selector);
        pool.buyCoverFrom(mumbai, 1, r);
    }

    function test_revert_notEnrolled() public {
        _quote(mumbai, 1);
        address[] memory r = new address[](1);
        r[0] = ridersC[0]; // a Chennai rider in a Mumbai cover
        vm.startPrank(payer);
        usd.approve(address(pool), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(RaincheckPool.NotEnrolled.selector, ridersC[0]));
        pool.buyCoverFrom(mumbai, 1, r);
        vm.stopPrank();
    }

    function test_revert_doubleCover() public {
        _coveredWeek1(mumbai, 2);
        address[] memory r = _riders(ridersM, 1);
        vm.startPrank(payer);
        usd.approve(address(pool), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(RaincheckPool.AlreadyCovered.selector, ridersM[0]));
        pool.buyCoverFrom(mumbai, 1, r);
        vm.stopPrank();
    }

    function test_revert_duplicateInBatch() public {
        _quote(mumbai, 1);
        address[] memory r = new address[](2);
        r[0] = ridersM[0];
        r[1] = ridersM[0];
        vm.startPrank(payer);
        usd.approve(address(pool), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(RaincheckPool.AlreadyCovered.selector, ridersM[0]));
        pool.buyCoverFrom(mumbai, 1, r);
        vm.stopPrank();
    }

    function test_revert_saleWindowClosed() public {
        _quote(mumbai, 1);
        vm.warp(pool.weekStart(1) - 1 days + 1);
        address[] memory r = _riders(ridersM, 1);
        // quote has expired by then too; cutoff check order: expiry first
        vm.expectRevert(RaincheckPool.QuoteExpired.selector);
        pool.buyCoverFrom(mumbai, 1, r);
    }

    function test_revert_solvencyCap() public {
        // reserves 200; max payout 5 x 3 events x 50 riders = 750 > 200
        _quote(mumbai, 1, 1_500_000, 5_000_000, 350, 3); // 1000 bps
        address[] memory r = new address[](50);
        for (uint256 i; i < 50; ++i) {
            r[i] = makeAddr(string.concat("bulk", vm.toString(i)));
        }
        vm.prank(owner);
        pool.enroll(mumbai, r);
        vm.startPrank(payer);
        usd.approve(address(pool), type(uint256).max);
        vm.expectRevert(RaincheckPool.SolvencyCapExceeded.selector);
        pool.buyCoverFrom(mumbai, 1, r);
        vm.stopPrank();
    }

    function test_revert_zoneCap() public {
        // zone cap 60% of reserves: 10 riders x 5 x 3 = 150 > 0.6 x (200 + 15 - 1.5)
        _quote(mumbai, 1, 1_500_000, 5_000_000, 350, 3);
        address[] memory r = _riders(ridersM, 10);
        vm.startPrank(payer);
        usd.approve(address(pool), type(uint256).max);
        vm.expectRevert(RaincheckPool.ZoneCapExceeded.selector);
        pool.buyCoverFrom(mumbai, 1, r);
        vm.stopPrank();
    }

    function test_zoneCap_justUnder_ok() public {
        _quote(mumbai, 1, 1_500_000, 5_000_000, 350, 3); // 15 per rider max loss
        address[] memory r = _riders(ridersM, 8); // 120 <= 0.6 x 210.8
        vm.startPrank(payer);
        usd.approve(address(pool), type(uint256).max);
        pool.buyCoverFrom(mumbai, 1, r);
        vm.stopPrank();
        assertEq(pool.zoneLiability(mumbai), 120_000_000);
    }

    function test_revert_authReplay() public {
        _quote(mumbai, 1);
        address[] memory r = _riders(ridersM, 1);
        bytes32 nonce = keccak256("n1");
        (uint8 v, bytes32 rr, bytes32 s) = _auth(payerPk, address(pool), 400_000, nonce);
        pool.buyCover(mumbai, 1, r, payer, 0, block.timestamp + 1 hours, nonce, v, rr, s);
        address[] memory r2 = new address[](1);
        r2[0] = ridersM[1];
        vm.expectRevert(bytes("FiatTokenV2: authorization is used or canceled"));
        pool.buyCover(mumbai, 1, r2, payer, 0, block.timestamp + 1 hours, nonce, v, rr, s);
    }

    function test_revert_authWrongAmount() public {
        _quote(mumbai, 1);
        address[] memory r = _riders(ridersM, 2); // needs 0.80, signed 0.40
        bytes32 nonce = keccak256("n2");
        (uint8 v, bytes32 rr, bytes32 s) = _auth(payerPk, address(pool), 400_000, nonce);
        vm.expectRevert(bytes("FiatTokenV2: invalid signature"));
        pool.buyCover(mumbai, 1, r, payer, 0, block.timestamp + 1 hours, nonce, v, rr, s);
    }

    function test_checkCover_ok_and_errors() public {
        assertEq(pool.checkCover(mumbai, 1, 1), RaincheckPool.NoQuote.selector);
        _quote(mumbai, 1);
        assertEq(pool.checkCover(mumbai, 1, 0), RaincheckPool.NoRiders.selector);
        assertEq(pool.checkCover(mumbai, 1, 3), bytes4(0));
    }

    function test_premiumsCountTowardReserves() public {
        // Selling cover raises reserves by the net premium, so later sales have slightly more room.
        uint256 r0 = pool.reserves();
        _coveredWeek1(mumbai, 10);
        assertEq(pool.reserves(), r0 + 4_000_000 - 400_000);
    }
}
