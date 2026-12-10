// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {RaincheckPool} from "../src/RaincheckPool.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

abstract contract Base is Test {
    RaincheckPool internal pool;
    MockUSD internal usd;

    uint64 internal constant GENESIS = 1_780_000_000;
    uint32 internal constant DAY = 1 days;
    uint256 internal constant ONE = 1e6; // 1 tUSD8

    address internal owner = makeAddr("platform");
    address internal guardian = makeAddr("guardian");
    address internal relayer = makeAddr("relayer");
    address internal uwPayee = makeAddr("uwPayee");

    uint256 internal uwPk = 0xA11CE;
    uint256 internal srcAPk = 0x0A;
    uint256 internal srcBPk = 0x0B;
    uint256 internal payerPk = 0xFA17;
    address internal uw;
    address internal srcA;
    address internal srcB;
    address internal payer;

    uint32 internal mumbai;
    uint32 internal chennai;
    address[] internal ridersM;
    address[] internal ridersC;

    function _policy() internal pure virtual returns (RaincheckPool.Policy memory p) {
        p = RaincheckPool.Policy({
            minRateBps: 300,
            maxRateBps: 4000,
            maxRateStepBps: 2500,
            solvencyBps: 10_000,
            zoneCapBps: 6000,
            saleCutoff: 1 days,
            rainLock: 2 days,
            challengeWindow: 1 hours,
            reportWindow: 2 days,
            quoteMaxLife: 6 days,
            minTriggerTenthsMm: 100,
            maxTriggerTenthsMm: 1500,
            maxEventsPerWeek: 3,
            maxRidersPerCover: 50,
            underwriterFeeBps: 1000,
            maxPayoutPerEvent: uint128(5 * ONE)
        });
    }

    function setUp() public virtual {
        vm.warp(GENESIS);
        uw = vm.addr(uwPk);
        srcA = vm.addr(srcAPk);
        srcB = vm.addr(srcBPk);
        payer = vm.addr(payerPk);

        usd = new MockUSD();
        pool = new RaincheckPool(IERC20(address(usd)), GENESIS, DAY, owner, _policy());

        vm.startPrank(owner);
        pool.setGuardian(guardian);
        pool.setAttester(0, srcA);
        pool.setAttester(1, srcB);
        pool.setUnderwriter(uw, GENESIS + 30 days, uwPayee);
        mumbai = pool.addZone("Mumbai", 190760, 728777);
        chennai = pool.addZone("Chennai", 130827, 802707);
        for (uint256 i; i < 10; ++i) {
            ridersM.push(makeAddr(string.concat("riderM", vm.toString(i))));
            ridersC.push(makeAddr(string.concat("riderC", vm.toString(i))));
        }
        pool.enroll(mumbai, ridersM);
        pool.enroll(chennai, ridersC);
        vm.stopPrank();

        usd.mint(owner, 1000 * ONE);
        usd.mint(payer, 1000 * ONE);
        vm.startPrank(owner);
        usd.approve(address(pool), type(uint256).max);
        pool.fund(200 * ONE);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ helpers

    /// @dev default quote: week 1, 0.40 premium, 2.00 payout, 35 mm trigger, 2 events -> rate 1000 bps
    function _quote(uint32 zone, uint32 week) internal {
        _quote(zone, week, uint128(ONE * 40 / 100), uint128(2 * ONE), 350, 2);
    }

    function _quote(uint32 zone, uint32 week, uint128 premium, uint128 payout, uint32 trig, uint8 maxEv) internal {
        uint64 exp = _expiry(week); // compute before prank: a view call on pool would eat the prank
        vm.prank(uw);
        pool.postQuote(zone, week, premium, payout, trig, maxEv, exp, "test quote");
    }

    function _expiry(uint32 week) internal view returns (uint64) {
        // computed locally (no call on pool) so it can be used inline after vm.prank / vm.expectRevert
        uint256 ws = uint256(GENESIS) + uint256(week) * 7 * DAY;
        uint256 e = ws - 1 days; // latest legal: expiresAt + saleCutoff <= weekStart
        uint256 maxLife = block.timestamp + 6 days;
        if (e > maxLife) e = maxLife;
        return uint64(e);
    }

    function _riders(address[] storage src, uint256 n) internal view returns (address[] memory out) {
        out = new address[](n);
        for (uint256 i; i < n; ++i) {
            out[i] = src[i];
        }
    }

    function _auth(uint256 pk, address to, uint256 value, bytes32 nonce)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        address from = vm.addr(pk);
        bytes32 structHash = keccak256(
            abi.encode(
                usd.RECEIVE_WITH_AUTHORIZATION_TYPEHASH(), from, to, value, uint256(0), block.timestamp + 1 hours, nonce
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", usd.DOMAIN_SEPARATOR(), structHash));
        (v, r, s) = vm.sign(pk, digest);
    }

    function _buy(uint32 zone, uint32 week, address[] memory riders) internal {
        (uint128 premium,,,,,,) = pool.quotes(zone, week);
        uint256 total = uint256(premium) * riders.length;
        bytes32 nonce = keccak256(abi.encode(zone, week, riders.length, block.timestamp, gasleft()));
        (uint8 v, bytes32 r, bytes32 s) = _auth(payerPk, address(pool), total, nonce);
        vm.prank(relayer);
        pool.buyCover(zone, week, riders, payer, 0, block.timestamp + 1 hours, nonce, v, r, s);
    }

    function _sign(uint256 pk, RaincheckPool.Report memory rep) internal view returns (bytes memory) {
        bytes32 digest = _reportDigest(address(pool), rep);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    /// @dev EIP-712 digest computed locally so _sign can be used inline after vm.expectRevert
    function _reportDigest(address target, RaincheckPool.Report memory rep) internal view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("RaincheckPool"),
                keccak256("1"),
                block.chainid,
                target
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Report(uint32 zoneId,uint32 day,uint32 rainTenthsMm,uint32 obsDate,uint8 source)"),
                rep.zoneId,
                rep.day,
                rep.rainTenthsMm,
                rep.obsDate,
                rep.source
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    function _rep(uint32 zone, uint32 day, uint32 rain, uint8 source)
        internal
        pure
        returns (RaincheckPool.Report memory)
    {
        return RaincheckPool.Report({zoneId: zone, day: day, rainTenthsMm: rain, obsDate: 20250701 + day, source: source});
    }

    function _report(uint32 zone, uint32 day, uint32 rainA, uint32 rainB) internal {
        RaincheckPool.Report memory a = _rep(zone, day, rainA, 0);
        RaincheckPool.Report memory b = _rep(zone, day, rainB, 1);
        pool.submitReport(a, _sign(srcAPk, a));
        pool.submitReport(b, _sign(srcBPk, b));
    }

    function _toDayEnd(uint32 day) internal {
        uint256 t = pool.dayStart(day + 1);
        if (block.timestamp < t) vm.warp(t);
    }

    function _status(uint32 zone, uint32 day) internal view returns (RaincheckPool.DayStatus st) {
        (,,,, st,) = pool.dayInfo(zone, day);
    }

    /// @dev quote + buy N riders on week 1 for a zone, then move to the end of `day`
    function _coveredWeek1(uint32 zone, uint256 n) internal returns (address[] memory riders) {
        _quote(zone, 1);
        riders = _riders(zone == mumbai ? ridersM : ridersC, n);
        _buy(zone, 1, riders);
    }
}
