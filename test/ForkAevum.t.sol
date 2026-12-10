// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {RaincheckPool} from "../src/RaincheckPool.sol";
import {IERC3009} from "../src/interfaces/IERC3009.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface IFiatToken {
    function name() external view returns (string memory);
    function version() external view returns (string memory);
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function isBlacklisted(address) external view returns (bool);
}

/// @notice Runs against a fork of live Aevum testnet and the real tUSD8 (Circle FiatTokenV2_2 fork).
///         Skipped unless AEVUM_RPC and FORK_HOLDER_PK (a key holding some tUSD8) are set.
///         AEVUM_RPC=https://rpc-test.qday.info FORK_HOLDER_PK=0x... forge test --match-contract ForkAevum
contract ForkAevumTest is Test {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    bytes32 constant RECEIVE_TYPEHASH = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );

    bool internal live;
    uint256 internal holderPk;
    address internal holder;
    RaincheckPool internal pool;
    uint256 internal uwPk = 0xA11CE;
    uint256 internal aPk = 0x0A;
    uint256 internal bPk = 0x0B;

    function setUp() public {
        string memory rpc = vm.envOr("AEVUM_RPC", string(""));
        holderPk = vm.envOr("FORK_HOLDER_PK", uint256(0));
        if (bytes(rpc).length == 0 || holderPk == 0) return;
        vm.createSelectFork(rpc);
        live = true;
        holder = vm.addr(holderPk);
        RaincheckPool.Policy memory p = RaincheckPool.Policy({
            minRateBps: 300,
            maxRateBps: 4000,
            maxRateStepBps: 2500,
            solvencyBps: 10_000,
            zoneCapBps: 6000,
            saleCutoff: 60,
            rainLock: 120,
            challengeWindow: 30,
            reportWindow: 600,
            quoteMaxLife: 3600,
            minTriggerTenthsMm: 100,
            maxTriggerTenthsMm: 1500,
            maxEventsPerWeek: 3,
            maxRidersPerCover: 50,
            underwriterFeeBps: 1000,
            maxPayoutPerEvent: 10_000
        });
        pool = new RaincheckPool(IERC20(TUSD8), uint64(block.timestamp), 60, address(this), p);
        pool.setAttester(0, vm.addr(aPk));
        pool.setAttester(1, vm.addr(bPk));
        pool.setUnderwriter(vm.addr(uwPk), uint64(block.timestamp + 1 days), address(this));
        pool.addZone("Chennai", 130827, 802707);
        address[] memory r = new address[](2);
        r[0] = makeAddr("riderA");
        r[1] = makeAddr("riderB");
        pool.enroll(0, r);
    }

    function _sigAuth(address to, uint256 value, bytes32 nonce) internal view returns (uint8, bytes32, bytes32) {
        bytes32 sh = keccak256(abi.encode(RECEIVE_TYPEHASH, holder, to, value, 0, block.timestamp + 600, nonce));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", IFiatToken(TUSD8).DOMAIN_SEPARATOR(), sh));
        return vm.sign(holderPk, digest);
    }

    function test_fork_realTokenIsFiatTokenV2() public view {
        if (!live) return;
        assertEq(IFiatToken(TUSD8).version(), "2");
        assertFalse(IFiatToken(TUSD8).isBlacklisted(holder));
    }

    function test_fork_fundAndBuyWithRealEip3009() public {
        if (!live) return;
        bytes32 n1 = keccak256("fork-fund");
        (uint8 v, bytes32 r, bytes32 s) = _sigAuth(address(pool), 50_000, n1);
        pool.fundWithAuthorization(holder, 50_000, 0, block.timestamp + 600, n1, v, r, s);
        assertEq(IERC20(TUSD8).balanceOf(address(pool)), 50_000);

        vm.prank(vm.addr(uwPk));
        pool.postQuote(0, 1, 2_000, 10_000, 350, 2, uint64(block.timestamp + 300), "fork test"); // 1000 bps
        address[] memory riders = pool.coveredRiders(0, 1);
        assertEq(riders.length, 0);
        address[] memory rs = new address[](2);
        rs[0] = makeAddr("riderA");
        rs[1] = makeAddr("riderB");
        bytes32 n2 = keccak256("fork-buy");
        (v, r, s) = _sigAuth(address(pool), 4_000, n2);
        pool.buyCover(0, 1, rs, holder, 0, block.timestamp + 600, n2, v, r, s);
        assertTrue(IERC3009(TUSD8).authorizationState(holder, n2));

        // rain on day 8 (week 1), both sources agree -> riders paid in real tUSD8
        vm.warp(pool.dayStart(9));
        RaincheckPool.Report memory a = RaincheckPool.Report(0, 8, 520, 20261210, 0);
        RaincheckPool.Report memory b = RaincheckPool.Report(0, 8, 470, 20261210, 1);
        (v, r, s) = vm.sign(aPk, pool.reportDigest(a));
        pool.submitReport(a, abi.encodePacked(r, s, v));
        (v, r, s) = vm.sign(bPk, pool.reportDigest(b));
        pool.submitReport(b, abi.encodePacked(r, s, v));
        vm.warp(block.timestamp + 30);
        pool.settle(0, 8);
        assertEq(IERC20(TUSD8).balanceOf(rs[0]), 10_000);
        assertEq(IERC20(TUSD8).balanceOf(rs[1]), 10_000);
    }

    function test_fork_replayedAuthorizationRejectedByRealToken() public {
        if (!live) return;
        bytes32 n1 = keccak256("fork-replay");
        (uint8 v, bytes32 r, bytes32 s) = _sigAuth(address(pool), 1_000, n1);
        pool.fundWithAuthorization(holder, 1_000, 0, block.timestamp + 600, n1, v, r, s);
        vm.expectRevert();
        pool.fundWithAuthorization(holder, 1_000, 0, block.timestamp + 600, n1, v, r, s);
    }
}
