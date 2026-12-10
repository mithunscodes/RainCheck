// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {RaincheckPool} from "../src/RaincheckPool.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract AdminTest is Base {
    function test_constructor_rejectsZeroToken() public {
        vm.expectRevert(RaincheckPool.ZeroAddress.selector);
        new RaincheckPool(IERC20(address(0)), GENESIS, DAY, owner, _policy());
    }

    function test_constructor_rejectsZeroOwner() public {
        vm.expectRevert(RaincheckPool.ZeroAddress.selector);
        new RaincheckPool(usd, GENESIS, DAY, address(0), _policy());
    }

    function test_constructor_rejectsZeroDay() public {
        vm.expectRevert(RaincheckPool.BadPolicy.selector);
        new RaincheckPool(usd, GENESIS, 0, owner, _policy());
    }

    function test_policy_rejectsZeroMinRate() public {
        RaincheckPool.Policy memory p = _policy();
        p.minRateBps = 0;
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.BadPolicy.selector);
        pool.setPolicy(p);
    }

    function test_policy_rejectsMinAboveMax() public {
        RaincheckPool.Policy memory p = _policy();
        p.minRateBps = 5000;
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.BadPolicy.selector);
        pool.setPolicy(p);
    }

    function test_policy_rejectsMaxRateOver100pct() public {
        RaincheckPool.Policy memory p = _policy();
        p.maxRateBps = 10_001;
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.BadPolicy.selector);
        pool.setPolicy(p);
    }

    function test_policy_rejectsZeroSolvency() public {
        RaincheckPool.Policy memory p = _policy();
        p.solvencyBps = 0;
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.BadPolicy.selector);
        pool.setPolicy(p);
    }

    function test_policy_rejectsZoneCapAboveSolvency() public {
        RaincheckPool.Policy memory p = _policy();
        p.zoneCapBps = 10_001;
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.BadPolicy.selector);
        pool.setPolicy(p);
    }

    function test_policy_rejectsTriggerBand() public {
        RaincheckPool.Policy memory p = _policy();
        p.minTriggerTenthsMm = 2000;
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.BadPolicy.selector);
        pool.setPolicy(p);
    }

    function test_policy_rejectsEventsOver7() public {
        RaincheckPool.Policy memory p = _policy();
        p.maxEventsPerWeek = 8;
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.BadPolicy.selector);
        pool.setPolicy(p);
    }

    function test_policy_rejectsHighFee() public {
        RaincheckPool.Policy memory p = _policy();
        p.underwriterFeeBps = 2001;
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.BadPolicy.selector);
        pool.setPolicy(p);
    }

    function test_policy_rejectsZeroReportWindow() public {
        RaincheckPool.Policy memory p = _policy();
        p.reportWindow = 0;
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.BadPolicy.selector);
        pool.setPolicy(p);
    }

    function test_revert_setPolicy_notOwner() public {
        RaincheckPool.Policy memory p = _policy();
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.NotOwner.selector);
        pool.setPolicy(p);
    }

    function test_setPolicy_owner() public {
        RaincheckPool.Policy memory p = _policy();
        p.minRateBps = 500;
        vm.prank(owner);
        pool.setPolicy(p);
        assertEq(pool.getPolicy().minRateBps, 500);
    }

    function test_revert_guardianCannotUnpause() public {
        vm.prank(guardian);
        pool.pause();
        vm.prank(guardian);
        vm.expectRevert(RaincheckPool.NotOwner.selector);
        pool.unpause();
        vm.prank(owner);
        pool.unpause();
        assertFalse(pool.paused());
    }

    function test_revert_underwriterCannotPause() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.NotGuardian.selector);
        pool.pause();
    }

    function test_revert_underwriterCannotRevokeItselfOrOthers() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.NotGuardian.selector);
        pool.revokeUnderwriter();
    }

    function test_revert_underwriterCannotEnroll() public {
        address[] memory r = new address[](1);
        r[0] = uw;
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.NotOwner.selector);
        pool.enroll(mumbai, r);
    }

    function test_revert_underwriterCannotWithdraw() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.NotOwner.selector);
        pool.withdrawReserves(uw, 1);
    }

    function test_revert_underwriterCannotSetAttester() public {
        vm.prank(uw);
        vm.expectRevert(RaincheckPool.NotOwner.selector);
        pool.setAttester(0, uw);
    }

    function test_revert_setUnderwriter_pastExpiry() public {
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.BadExpiry.selector);
        pool.setUnderwriter(uw, uint64(block.timestamp), uwPayee);
    }

    function test_revert_setUnderwriter_zero() public {
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.ZeroAddress.selector);
        pool.setUnderwriter(address(0), uint64(block.timestamp + 1), uwPayee);
    }

    function test_revert_setAttester_badSource() public {
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.BadSource.selector);
        pool.setAttester(2, srcA);
    }

    function test_revert_setAttester_zero() public {
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.ZeroAddress.selector);
        pool.setAttester(0, address(0));
    }

    function test_enroll_idempotent() public {
        uint32 c0 = pool.enrolledCount(mumbai);
        address[] memory r = _riders(ridersM, 3);
        vm.prank(owner);
        pool.enroll(mumbai, r);
        assertEq(pool.enrolledCount(mumbai), c0);
    }

    function test_unenroll() public {
        address[] memory r = _riders(ridersM, 2);
        vm.prank(owner);
        pool.unenroll(mumbai, r);
        assertFalse(pool.enrolled(mumbai, ridersM[0]));
        assertEq(pool.enrolledCount(mumbai), 8);
    }

    function test_revert_enroll_zeroAddress() public {
        address[] memory r = new address[](1);
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.ZeroAddress.selector);
        pool.enroll(mumbai, r);
    }

    function test_revert_enroll_unknownZone() public {
        address[] memory r = _riders(ridersM, 1);
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.ZoneInactive.selector);
        pool.enroll(42, r);
    }

    function test_addZone_increments() public {
        vm.prank(owner);
        uint32 id = pool.addZone("Jakarta", -62088, 1068456);
        assertEq(id, 2);
        assertEq(pool.zoneCount(), 3);
        (string memory name, int32 lat,, bool active) = pool.zones(id);
        assertEq(name, "Jakarta");
        assertEq(lat, -62088);
        assertTrue(active);
    }

    function test_withdraw_freeReserves() public {
        vm.prank(owner);
        pool.withdrawReserves(owner, 50 * ONE);
        assertEq(pool.reserves(), 150 * ONE);
    }

    function test_revert_withdraw_breaksSolvency() public {
        _coveredWeek1(mumbai, 4); // liability 16.00
        uint256 w = pool.withdrawable();
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.ReservesLocked.selector);
        pool.withdrawReserves(owner, w + 1);
        vm.prank(owner);
        pool.withdrawReserves(owner, w);
        assertGe(pool.reserves(), pool.totalLiability());
    }

    function test_revert_withdraw_toZero() public {
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.ZeroAddress.selector);
        pool.withdrawReserves(address(0), 1);
    }

    function test_fundWithAuthorization() public {
        bytes32 nonce = keccak256("fund");
        (uint8 v, bytes32 r, bytes32 s) = _auth(payerPk, address(pool), 10 * ONE, nonce);
        uint256 r0 = pool.reserves();
        pool.fundWithAuthorization(payer, 10 * ONE, 0, block.timestamp + 1 hours, nonce, v, r, s);
        assertEq(pool.reserves(), r0 + 10 * ONE);
    }

    function test_transferOwnership() public {
        address n = makeAddr("newOwner");
        vm.prank(owner);
        pool.transferOwnership(n);
        assertEq(pool.owner(), n);
        // the old owner lost owner-only powers
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.NotOwner.selector);
        pool.setGuardian(owner);
    }

    function test_revert_transferOwnership_zero() public {
        vm.prank(owner);
        vm.expectRevert(RaincheckPool.ZeroAddress.selector);
        pool.transferOwnership(address(0));
    }

    function test_timeHelpers() public view {
        assertEq(pool.currentDay(), 0);
        assertEq(pool.weekStart(2), GENESIS + 14 days);
        assertEq(pool.weekOf(13), 1);
        assertEq(pool.weekOf(14), 2);
    }

    function test_currentDay_beforeGenesis() public {
        vm.warp(GENESIS - 100);
        assertEq(pool.currentDay(), 0);
    }
}
