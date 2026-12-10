// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC3009} from "./interfaces/IERC3009.sol";

/// @title RaincheckPool
/// @notice Parametric rain cover for delivery riders. A platform funds the pool and enrols riders by
///         zone. An AI underwriter (a scoped, expiring key) prices weekly cover. Two independent rain
///         sources sign daily reports; when both agree the trigger was hit, every covered rider in the
///         zone is paid after a short challenge window. No claim forms.
/// @dev    The new control is a LIABILITY cap for an AI agent: the underwriter can only write promises
///         the pool can keep (solvency cap, zone cap, price band, weekly price speed limit, no sales
///         once rain has started). It never holds money and cannot pay anyone.
contract RaincheckPool is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ types

    struct Policy {
        uint16 minRateBps; // premium per rider / max liability per rider, lower bound
        uint16 maxRateBps; // upper bound
        uint16 maxRateStepBps; // max relative change vs the zone's previous quote (0 = no limit)
        uint32 solvencyBps; // total liability <= reserves * solvencyBps / 10000
        uint32 zoneCapBps; // one zone's liability <= reserves * zoneCapBps / 10000 (<= solvencyBps)
        uint32 saleCutoff; // seconds before a week starts when quoting and sales close
        uint32 rainLock; // seconds a zone stays closed to new quotes after confirmed rain
        uint32 challengeWindow; // seconds between a confirmed trigger and settlement
        uint32 reportWindow; // seconds after a day ends during which reports are accepted
        uint32 quoteMaxLife; // max seconds a quote may stay open
        uint32 minTriggerTenthsMm;
        uint32 maxTriggerTenthsMm;
        uint8 maxEventsPerWeek;
        uint16 maxRidersPerCover;
        uint16 underwriterFeeBps; // share of premium credited to the underwriter's bond
        uint128 maxPayoutPerEvent;
    }

    struct Zone {
        string name;
        int32 lat1e4;
        int32 lon1e4;
        bool active;
    }

    struct Quote {
        uint128 premiumPerRider;
        uint128 payoutPerEvent;
        uint32 triggerTenthsMm;
        uint8 maxEvents;
        uint64 expiresAt;
        uint16 rateBps;
        bool exists;
    }

    struct ZoneWeek {
        uint128 premiums; // gross premiums received
        uint128 paid; // payouts made
        uint128 liability; // outstanding promised payouts
        uint128 unpaid; // payouts the pool could not make (only possible when caps are off)
        uint32 riders;
        uint8 events;
        bool closed;
    }

    enum DayStatus {
        None,
        Partial, // one source in
        Dry, // both in, neither at trigger
        Disputed, // sources disagree on the trigger
        Triggered, // both at or above trigger, waiting out the challenge window
        Settled,
        Vetoed,
        NoCover // both in, trigger hit or not, but no cover existed
    }

    struct Day {
        uint32[2] rain; // tenths of mm per source
        bool[2] reported;
        DayStatus status;
        uint64 readyAt;
    }

    struct Report {
        uint32 zoneId;
        uint32 day;
        uint32 rainTenthsMm;
        uint32 obsDate; // real-world date of the observation, yyyymmdd, for the audit trail
        uint8 source;
    }

    // ------------------------------------------------------------------ errors

    error NotOwner();
    error NotGuardian();
    error NotUnderwriter();
    error UnderwriterExpired();
    error SalesPaused();
    error ZoneInactive();
    error SaleWindowClosed();
    error RainLocked();
    error QuoteLocked();
    error PayoutTooHigh();
    error TriggerOutOfBand();
    error BadMaxEvents();
    error BadExpiry();
    error RateBelowFloor();
    error RateAboveCeiling();
    error RateMovedTooFast();
    error NoQuote();
    error QuoteExpired();
    error TooManyRiders();
    error NoRiders();
    error NotEnrolled(address rider);
    error AlreadyCovered(address rider);
    error SolvencyCapExceeded();
    error ZoneCapExceeded();
    error BadSource();
    error BadSigner();
    error AlreadyReported();
    error DayNotOver();
    error ReportTooLate();
    error NotTriggered();
    error ChallengeWindowOpen();
    error ChallengeWindowOver();
    error EventLimitReached();
    error WeekNotOver();
    error WeekClosed();
    error ReservesLocked();
    error BondLocked();
    error BadPolicy();
    error ZeroAddress();
    error RationaleTooLong();
    error NothingOwed();

    // ------------------------------------------------------------------ events

    event ZoneAdded(uint32 indexed zoneId, string name, int32 lat1e4, int32 lon1e4);
    event ZoneActive(uint32 indexed zoneId, bool active);
    event RiderEnrolled(uint32 indexed zoneId, address indexed rider);
    event RiderRemoved(uint32 indexed zoneId, address indexed rider);
    event PolicySet(Policy policy);
    event UnderwriterSet(address indexed underwriter, uint64 expiresAt, address payee);
    event UnderwriterRevoked(address indexed by);
    event AttesterSet(uint8 indexed source, address signer);
    event GuardianSet(address guardian);
    event Paused(address indexed by);
    event Unpaused(address indexed by);
    event Funded(address indexed from, uint256 amount);
    event ReservesWithdrawn(address indexed to, uint256 amount);
    event QuotePosted(
        uint32 indexed zoneId,
        uint32 indexed week,
        uint128 premiumPerRider,
        uint128 payoutPerEvent,
        uint32 triggerTenthsMm,
        uint8 maxEvents,
        uint16 rateBps,
        uint64 expiresAt,
        string rationale
    );
    event CoverBought(
        uint32 indexed zoneId, uint32 indexed week, address indexed payer, uint32 riders, uint256 premium, uint256 liability
    );
    event ReportAccepted(
        uint32 indexed zoneId, uint32 indexed day, uint8 indexed source, uint32 rainTenthsMm, uint32 obsDate
    );
    event DayResolved(uint32 indexed zoneId, uint32 indexed day, DayStatus status, uint32 rainA, uint32 rainB);
    event SourcesDisagree(uint32 indexed zoneId, uint32 indexed day, uint32 rainA, uint32 rainB, uint32 trigger);
    event RiderPaid(uint32 indexed zoneId, uint32 indexed day, address indexed rider, uint256 amount);
    event RiderOwed(uint32 indexed zoneId, uint32 indexed day, address indexed rider, uint256 amount);
    event RiderUnpaid(uint32 indexed zoneId, uint32 indexed day, address indexed rider, uint256 amount);
    event EventSettled(uint32 indexed zoneId, uint32 indexed day, uint32 riders, uint256 paid, uint256 unpaid);
    event EventVetoed(uint32 indexed zoneId, uint32 indexed day, address indexed by, string reason);
    event WeekClosedOut(
        uint32 indexed zoneId, uint32 indexed week, uint256 premiums, uint256 paid, uint256 slashed, uint256 lossRatioBps
    );
    event BondSlashed(address indexed payee, uint256 amount);
    event BondWithdrawn(address indexed payee, uint256 amount);
    event OwedClaimed(address indexed rider, uint256 amount);

    // ------------------------------------------------------------------ constants

    bytes32 public constant REPORT_TYPEHASH =
        keccak256("Report(uint32 zoneId,uint32 day,uint32 rainTenthsMm,uint32 obsDate,uint8 source)");
    uint256 public constant MAX_RATIONALE = 600;
    uint256 internal constant BPS = 10_000;

    // ------------------------------------------------------------------ state

    IERC20 public immutable token;
    uint64 public immutable genesis;
    uint32 public immutable dayLength;

    address public owner;
    address public guardian;
    bool public paused;

    address public underwriter;
    uint64 public underwriterExpiresAt;
    address public underwriterPayee;

    address[2] public attester;
    Policy internal policy;

    uint32 public zoneCount;
    mapping(uint32 => Zone) public zones;
    mapping(uint32 => mapping(address => bool)) public enrolled;
    mapping(uint32 => uint32) public enrolledCount;

    mapping(uint32 => mapping(uint32 => Quote)) public quotes; // zone => week => quote
    mapping(uint32 => uint16) public lastRateBps; // zone => rate of the latest quote
    mapping(uint32 => uint64) public rainLockUntil;

    mapping(uint32 => mapping(uint32 => ZoneWeek)) public zoneWeeks;
    mapping(uint32 => mapping(uint32 => address[])) internal _covered;
    mapping(uint32 => mapping(uint32 => mapping(address => bool))) public isCovered;
    mapping(uint32 => mapping(uint32 => Day)) internal _days; // zone => day

    uint256 public totalLiability;
    mapping(uint32 => uint256) public zoneLiability;
    uint256 public bond; // underwriter's fee bond, held inside the pool, first loss
    uint256 public totalOwed; // payouts a rider's address refused (e.g. blacklisted), claimable later
    mapping(address => uint256) public owed;

    // underwriter track record (also mirrored to ERC-8004 reputation off-chain)
    uint256 public uwPremiums;
    uint256 public uwPaid;
    uint32 public uwWeeksClosed;

    // ------------------------------------------------------------------ modifiers

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyGuardianOrOwner() {
        if (msg.sender != guardian && msg.sender != owner) revert NotGuardian();
        _;
    }

    // ------------------------------------------------------------------ constructor

    constructor(IERC20 token_, uint64 genesis_, uint32 dayLength_, address owner_, Policy memory policy_)
        EIP712("RaincheckPool", "1")
    {
        if (address(token_) == address(0) || owner_ == address(0)) revert ZeroAddress();
        if (dayLength_ == 0) revert BadPolicy();
        token = token_;
        genesis = genesis_;
        dayLength = dayLength_;
        owner = owner_;
        _setPolicy(policy_);
    }

    // ------------------------------------------------------------------ time

    function currentDay() public view returns (uint32) {
        if (block.timestamp < genesis) return 0;
        return uint32((block.timestamp - genesis) / dayLength);
    }

    function dayStart(uint32 day) public view returns (uint256) {
        return uint256(genesis) + uint256(day) * dayLength;
    }

    function weekStart(uint32 week) public view returns (uint256) {
        return dayStart(week * 7);
    }

    function weekOf(uint32 day) public pure returns (uint32) {
        return day / 7;
    }

    // ------------------------------------------------------------------ admin

    function setPolicy(Policy calldata p) external onlyOwner {
        _setPolicy(p);
    }

    function _setPolicy(Policy memory p) internal {
        if (p.minRateBps == 0 || p.minRateBps > p.maxRateBps || p.maxRateBps > BPS) revert BadPolicy();
        if (p.solvencyBps == 0 || p.zoneCapBps == 0 || p.zoneCapBps > p.solvencyBps) revert BadPolicy();
        if (p.minTriggerTenthsMm == 0 || p.minTriggerTenthsMm > p.maxTriggerTenthsMm) revert BadPolicy();
        if (p.maxEventsPerWeek == 0 || p.maxEventsPerWeek > 7) revert BadPolicy();
        if (p.maxRidersPerCover == 0 || p.maxPayoutPerEvent == 0) revert BadPolicy();
        if (p.underwriterFeeBps > 2_000) revert BadPolicy();
        if (p.reportWindow == 0 || p.quoteMaxLife == 0) revert BadPolicy();
        policy = p;
        emit PolicySet(p);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        owner = newOwner;
    }

    function setGuardian(address g) external onlyOwner {
        guardian = g;
        emit GuardianSet(g);
    }

    function setAttester(uint8 source, address signer) external onlyOwner {
        if (source > 1) revert BadSource();
        if (signer == address(0)) revert ZeroAddress();
        attester[source] = signer;
        emit AttesterSet(source, signer);
    }

    /// @notice Give the AI underwriter a scoped key: it may only post quotes, until `expiresAt`.
    function setUnderwriter(address key, uint64 expiresAt, address payee) external onlyOwner {
        if (key == address(0) || payee == address(0)) revert ZeroAddress();
        if (expiresAt <= block.timestamp) revert BadExpiry();
        underwriter = key;
        underwriterExpiresAt = expiresAt;
        underwriterPayee = payee;
        emit UnderwriterSet(key, expiresAt, payee);
    }

    /// @notice Instantly kill the underwriter's key. Owner or guardian.
    function revokeUnderwriter() external onlyGuardianOrOwner {
        underwriter = address(0);
        underwriterExpiresAt = 0;
        emit UnderwriterRevoked(msg.sender);
    }

    /// @notice Freeze all new quotes and sales. Riders already covered stay covered.
    function pause() external onlyGuardianOrOwner {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused(msg.sender);
    }

    function addZone(string calldata name, int32 lat1e4, int32 lon1e4) external onlyOwner returns (uint32 id) {
        id = zoneCount++;
        zones[id] = Zone(name, lat1e4, lon1e4, true);
        emit ZoneAdded(id, name, lat1e4, lon1e4);
    }

    function setZoneActive(uint32 zoneId, bool active) external onlyOwner {
        if (zoneId >= zoneCount) revert ZoneInactive();
        zones[zoneId].active = active;
        emit ZoneActive(zoneId, active);
    }

    function enroll(uint32 zoneId, address[] calldata riders) external onlyOwner {
        if (zoneId >= zoneCount) revert ZoneInactive();
        for (uint256 i; i < riders.length; ++i) {
            address r = riders[i];
            if (r == address(0)) revert ZeroAddress();
            if (!enrolled[zoneId][r]) {
                enrolled[zoneId][r] = true;
                ++enrolledCount[zoneId];
                emit RiderEnrolled(zoneId, r);
            }
        }
    }

    function unenroll(uint32 zoneId, address[] calldata riders) external onlyOwner {
        for (uint256 i; i < riders.length; ++i) {
            address r = riders[i];
            if (enrolled[zoneId][r]) {
                enrolled[zoneId][r] = false;
                --enrolledCount[zoneId];
                emit RiderRemoved(zoneId, r);
            }
        }
    }

    // ------------------------------------------------------------------ money in / out

    /// @notice Fund the pool with a plain transferFrom (needs an approval).
    function fund(uint256 amount) external nonReentrant {
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit Funded(msg.sender, amount);
    }

    /// @notice Fund the pool gaslessly with a signed EIP-3009 receiveWithAuthorization.
    function fundWithAuthorization(
        address from,
        uint256 amount,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        IERC3009(address(token)).receiveWithAuthorization(
            from, address(this), amount, validAfter, validBefore, nonce, v, r, s
        );
        emit Funded(from, amount);
    }

    /// @notice Money the pool holds for itself: balance minus the underwriter bond and money owed to riders.
    function reserves() public view returns (uint256) {
        uint256 bal = token.balanceOf(address(this));
        uint256 held = bond + totalOwed;
        return bal > held ? bal - held : 0;
    }

    /// @notice The most the owner can withdraw without breaking the solvency cap.
    function withdrawable() public view returns (uint256) {
        uint256 res = reserves();
        // need: totalLiability <= (res - x) * solvencyBps / BPS  ->  x <= res - ceil(totalLiability * BPS / solvencyBps)
        uint256 needed = (totalLiability * BPS + policy.solvencyBps - 1) / policy.solvencyBps;
        if (totalLiability > 0 && needed < totalLiability) needed = totalLiability; // never below full backing
        return res > needed ? res - needed : 0;
    }

    function withdrawReserves(address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount > withdrawable()) revert ReservesLocked();
        token.safeTransfer(to, amount);
        emit ReservesWithdrawn(to, amount);
    }

    // ------------------------------------------------------------------ quoting (the AI underwriter)

    /// @notice Free check the app, the agent and the chain all agree on. Returns the error a postQuote
    ///         with these values would revert with, or 0x00000000 if it would pass.
    function checkQuote(
        address caller,
        uint32 zoneId,
        uint32 week,
        uint128 premiumPerRider,
        uint128 payoutPerEvent,
        uint32 triggerTenthsMm,
        uint8 maxEvents,
        uint64 expiresAt
    ) public view returns (bytes4) {
        if (caller != underwriter || caller == address(0)) return NotUnderwriter.selector;
        if (block.timestamp >= underwriterExpiresAt) return UnderwriterExpired.selector;
        if (paused) return SalesPaused.selector;
        if (zoneId >= zoneCount || !zones[zoneId].active) return ZoneInactive.selector;
        if (block.timestamp + policy.saleCutoff > weekStart(week)) return SaleWindowClosed.selector;
        if (block.timestamp < rainLockUntil[zoneId]) return RainLocked.selector;
        if (zoneWeeks[zoneId][week].riders > 0) return QuoteLocked.selector;
        Policy memory p = policy;
        if (payoutPerEvent == 0 || payoutPerEvent > p.maxPayoutPerEvent) return PayoutTooHigh.selector;
        if (triggerTenthsMm < p.minTriggerTenthsMm || triggerTenthsMm > p.maxTriggerTenthsMm) {
            return TriggerOutOfBand.selector;
        }
        if (maxEvents == 0 || maxEvents > p.maxEventsPerWeek) return BadMaxEvents.selector;
        if (
            expiresAt <= block.timestamp || expiresAt > block.timestamp + p.quoteMaxLife
                || expiresAt + p.saleCutoff > weekStart(week)
        ) return BadExpiry.selector;
        uint256 rate = _rate(premiumPerRider, payoutPerEvent, maxEvents);
        if (rate < p.minRateBps) return RateBelowFloor.selector;
        if (rate > p.maxRateBps) return RateAboveCeiling.selector;
        uint16 last = lastRateBps[zoneId];
        if (p.maxRateStepBps != 0 && last != 0) {
            uint256 hi = uint256(last) * (BPS + p.maxRateStepBps) / BPS;
            uint256 lo = uint256(last) * (BPS - _min(p.maxRateStepBps, BPS)) / BPS;
            if (rate > hi || rate < lo) return RateMovedTooFast.selector;
        }
        return bytes4(0);
    }

    function postQuote(
        uint32 zoneId,
        uint32 week,
        uint128 premiumPerRider,
        uint128 payoutPerEvent,
        uint32 triggerTenthsMm,
        uint8 maxEvents,
        uint64 expiresAt,
        string calldata rationale
    ) external {
        if (bytes(rationale).length > MAX_RATIONALE) revert RationaleTooLong();
        bytes4 err =
            checkQuote(msg.sender, zoneId, week, premiumPerRider, payoutPerEvent, triggerTenthsMm, maxEvents, expiresAt);
        if (err != bytes4(0)) _revertWith(err);
        uint16 rate = uint16(_rate(premiumPerRider, payoutPerEvent, maxEvents));
        quotes[zoneId][week] =
            Quote(premiumPerRider, payoutPerEvent, triggerTenthsMm, maxEvents, expiresAt, rate, true);
        lastRateBps[zoneId] = rate;
        emit QuotePosted(
            zoneId, week, premiumPerRider, payoutPerEvent, triggerTenthsMm, maxEvents, rate, expiresAt, rationale
        );
    }

    // ------------------------------------------------------------------ buying cover (the platform)

    function checkCover(uint32 zoneId, uint32 week, uint256 riderCount) public view returns (bytes4) {
        if (paused) return SalesPaused.selector;
        if (zoneId >= zoneCount || !zones[zoneId].active) return ZoneInactive.selector;
        Quote memory q = quotes[zoneId][week];
        if (!q.exists) return NoQuote.selector;
        if (block.timestamp >= q.expiresAt) return QuoteExpired.selector;
        if (block.timestamp + policy.saleCutoff > weekStart(week)) return SaleWindowClosed.selector;
        if (block.timestamp < rainLockUntil[zoneId]) return RainLocked.selector;
        if (riderCount == 0) return NoRiders.selector;
        if (riderCount > policy.maxRidersPerCover) return TooManyRiders.selector;
        uint256 premium = riderCount * q.premiumPerRider;
        uint256 newLiab = riderCount * uint256(q.payoutPerEvent) * q.maxEvents;
        uint256 fee = premium * policy.underwriterFeeBps / BPS;
        uint256 res = reserves() + premium - fee;
        if ((totalLiability + newLiab) * BPS > res * policy.solvencyBps) return SolvencyCapExceeded.selector;
        if ((zoneLiability[zoneId] + newLiab) * BPS > res * policy.zoneCapBps) return ZoneCapExceeded.selector;
        return bytes4(0);
    }

    /// @notice Buy a week of cover for enrolled riders, paying the premium with a signed EIP-3009
    ///         authorization (gasless for the payer; anyone may relay).
    function buyCover(
        uint32 zoneId,
        uint32 week,
        address[] calldata riders,
        address payer,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        bytes4 err = checkCover(zoneId, week, riders.length);
        if (err != bytes4(0)) _revertWith(err);
        Quote memory q = quotes[zoneId][week];
        uint256 premium = riders.length * q.premiumPerRider;
        IERC3009(address(token)).receiveWithAuthorization(
            payer, address(this), premium, validAfter, validBefore, nonce, v, r, s
        );
        _recordCover(zoneId, week, riders, payer, q, premium);
    }

    /// @notice Same as buyCover but pays with a plain transferFrom (for integrators with allowances).
    function buyCoverFrom(uint32 zoneId, uint32 week, address[] calldata riders) external nonReentrant {
        bytes4 err = checkCover(zoneId, week, riders.length);
        if (err != bytes4(0)) _revertWith(err);
        Quote memory q = quotes[zoneId][week];
        uint256 premium = riders.length * q.premiumPerRider;
        token.safeTransferFrom(msg.sender, address(this), premium);
        _recordCover(zoneId, week, riders, msg.sender, q, premium);
    }

    function _recordCover(
        uint32 zoneId,
        uint32 week,
        address[] calldata riders,
        address payer,
        Quote memory q,
        uint256 premium
    ) internal {
        ZoneWeek storage zw = zoneWeeks[zoneId][week];
        for (uint256 i; i < riders.length; ++i) {
            address rider = riders[i];
            if (!enrolled[zoneId][rider]) revert NotEnrolled(rider);
            if (isCovered[zoneId][week][rider]) revert AlreadyCovered(rider);
            isCovered[zoneId][week][rider] = true;
            _covered[zoneId][week].push(rider);
        }
        uint256 liab = riders.length * uint256(q.payoutPerEvent) * q.maxEvents;
        uint256 fee = premium * policy.underwriterFeeBps / BPS;
        bond += fee;
        zw.premiums += uint128(premium);
        zw.liability += uint128(liab);
        zw.riders += uint32(riders.length);
        totalLiability += liab;
        zoneLiability[zoneId] += liab;
        emit CoverBought(zoneId, week, payer, uint32(riders.length), premium, liab);
    }

    // ------------------------------------------------------------------ rain reports (two sources)

    function reportDigest(Report calldata rep) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(abi.encode(REPORT_TYPEHASH, rep.zoneId, rep.day, rep.rainTenthsMm, rep.obsDate, rep.source))
        );
    }

    /// @notice Anyone may relay a signed report. Each source reports a zone-day once.
    function submitReport(Report calldata rep, bytes calldata sig) external {
        if (rep.source > 1) revert BadSource();
        if (rep.zoneId >= zoneCount) revert ZoneInactive();
        address signer = ECDSA.recover(reportDigest(rep), sig);
        if (signer != attester[rep.source] || signer == address(0)) revert BadSigner();
        uint256 end = dayStart(rep.day + 1);
        if (block.timestamp < end) revert DayNotOver();
        if (block.timestamp > end + policy.reportWindow) revert ReportTooLate();
        Day storage d = _days[rep.zoneId][rep.day];
        if (d.reported[rep.source]) revert AlreadyReported();
        d.reported[rep.source] = true;
        d.rain[rep.source] = rep.rainTenthsMm;
        emit ReportAccepted(rep.zoneId, rep.day, rep.source, rep.rainTenthsMm, rep.obsDate);
        if (!d.reported[1 - rep.source]) {
            d.status = DayStatus.Partial;
            return;
        }
        _resolve(rep.zoneId, rep.day, d);
    }

    function _resolve(uint32 zoneId, uint32 day, Day storage d) internal {
        uint32 week = weekOf(day);
        Quote memory q = quotes[zoneId][week];
        ZoneWeek storage zw = zoneWeeks[zoneId][week];
        uint32 a = d.rain[0];
        uint32 b = d.rain[1];
        DayStatus st;
        if (zw.riders == 0 || !q.exists) {
            st = DayStatus.NoCover;
        } else {
            bool hitA = a >= q.triggerTenthsMm;
            bool hitB = b >= q.triggerTenthsMm;
            if (hitA && hitB) {
                st = DayStatus.Triggered;
                d.readyAt = uint64(block.timestamp + policy.challengeWindow);
            } else if (hitA || hitB) {
                st = DayStatus.Disputed;
                emit SourcesDisagree(zoneId, day, a, b, q.triggerTenthsMm);
            } else {
                st = DayStatus.Dry;
            }
        }
        // Burning-house guard: confirmed heavy rain closes the zone to new quotes and sales for a while,
        // whether or not anyone was covered.
        if (st == DayStatus.Triggered || (st == DayStatus.NoCover && _bothAbove(a, b))) {
            uint64 until = uint64(block.timestamp + policy.rainLock);
            if (until > rainLockUntil[zoneId]) rainLockUntil[zoneId] = until;
        }
        d.status = st;
        emit DayResolved(zoneId, day, st, a, b);
    }

    function _bothAbove(uint32 a, uint32 b) internal view returns (bool) {
        uint32 t = policy.minTriggerTenthsMm;
        return a >= t && b >= t;
    }

    // ------------------------------------------------------------------ settlement

    /// @notice Guardian can stop a triggered payout during the challenge window (e.g. a source was hacked).
    function veto(uint32 zoneId, uint32 day, string calldata reason) external onlyGuardianOrOwner {
        Day storage d = _days[zoneId][day];
        if (d.status != DayStatus.Triggered) revert NotTriggered();
        if (block.timestamp >= d.readyAt) revert ChallengeWindowOver();
        d.status = DayStatus.Vetoed;
        emit EventVetoed(zoneId, day, msg.sender, reason);
    }

    /// @notice Anyone can pay out a confirmed rain day once the challenge window has passed.
    function settle(uint32 zoneId, uint32 day) external nonReentrant {
        Day storage d = _days[zoneId][day];
        if (d.status != DayStatus.Triggered) revert NotTriggered();
        if (block.timestamp < d.readyAt) revert ChallengeWindowOpen();
        uint32 week = weekOf(day);
        ZoneWeek storage zw = zoneWeeks[zoneId][week];
        if (zw.closed) revert WeekClosed();
        Quote memory q = quotes[zoneId][week];
        if (zw.events >= q.maxEvents) revert EventLimitReached();
        d.status = DayStatus.Settled;
        zw.events += 1;

        address[] storage riders = _covered[zoneId][week];
        uint256 amt = q.payoutPerEvent;
        uint256 paid;
        uint256 unpaid;
        uint256 n = riders.length;
        for (uint256 i; i < n; ++i) {
            address rider = riders[i];
            if (reserves() < amt) {
                unpaid += amt;
                emit RiderUnpaid(zoneId, day, rider, amt);
                continue;
            }
            if (_tryTransfer(rider, amt)) {
                emit RiderPaid(zoneId, day, rider, amt);
            } else {
                // e.g. the stablecoin blacklisted this address: keep the money for the rider, don't block others
                owed[rider] += amt;
                totalOwed += amt;
                emit RiderOwed(zoneId, day, rider, amt);
            }
            paid += amt;
        }
        uint256 released = n * amt;
        zw.paid += uint128(paid);
        zw.unpaid += uint128(unpaid);
        zw.liability -= uint128(released);
        totalLiability -= released;
        zoneLiability[zoneId] -= released;
        emit EventSettled(zoneId, day, uint32(n), paid, unpaid);
    }

    /// @notice A rider whose address refused a payout can pull it to a new address later.
    function claimOwed(address to) external nonReentrant {
        uint256 amt = owed[msg.sender];
        if (amt == 0) revert NothingOwed();
        if (to == address(0)) revert ZeroAddress();
        owed[msg.sender] = 0;
        totalOwed -= amt;
        token.safeTransfer(to, amt);
        emit OwedClaimed(msg.sender, amt);
    }

    /// @notice After a week and its report window end: release unused liability, slash the underwriter
    ///         bond for any loss beyond the premiums, and update the underwriter's public track record.
    function closeWeek(uint32 zoneId, uint32 week) external nonReentrant {
        ZoneWeek storage zw = zoneWeeks[zoneId][week];
        if (zw.closed) revert WeekClosed();
        uint256 end = dayStart(week * 7 + 7) + policy.reportWindow + policy.challengeWindow;
        if (block.timestamp <= end) revert WeekNotOver();
        // a triggered-but-unsettled day must be settled first
        for (uint32 i; i < 7; ++i) {
            Day storage d = _days[zoneId][week * 7 + i];
            if (d.status == DayStatus.Triggered && zw.events < quotes[zoneId][week].maxEvents) {
                revert ChallengeWindowOpen();
            }
        }
        zw.closed = true;
        uint256 rest = zw.liability;
        zw.liability = 0;
        totalLiability -= rest;
        zoneLiability[zoneId] -= rest;

        uint256 fee = uint256(zw.premiums) * policy.underwriterFeeBps / BPS;
        uint256 net = uint256(zw.premiums) - fee;
        uint256 owedOut = uint256(zw.paid) + zw.unpaid;
        uint256 slashed;
        if (owedOut > net) {
            uint256 loss = owedOut - net;
            slashed = loss < bond ? loss : bond;
            if (slashed > 0) {
                bond -= slashed;
                emit BondSlashed(underwriterPayee, slashed);
            }
        }
        uwPremiums += zw.premiums;
        uwPaid += owedOut;
        if (zw.riders > 0) ++uwWeeksClosed;
        uint256 lr = zw.premiums == 0 ? 0 : owedOut * BPS / zw.premiums;
        emit WeekClosedOut(zoneId, week, zw.premiums, owedOut, slashed, lr);
    }

    /// @notice The underwriter's payee can withdraw its bond only when no cover is outstanding.
    function withdrawBond(address to) external nonReentrant {
        if (msg.sender != underwriterPayee) revert NotUnderwriter();
        if (totalLiability != 0) revert BondLocked();
        if (to == address(0)) revert ZeroAddress();
        uint256 amt = bond;
        bond = 0;
        token.safeTransfer(to, amt);
        emit BondWithdrawn(to, amt);
    }

    // ------------------------------------------------------------------ views

    function coveredRiders(uint32 zoneId, uint32 week) external view returns (address[] memory) {
        return _covered[zoneId][week];
    }

    function dayInfo(uint32 zoneId, uint32 day)
        external
        view
        returns (uint32 rainA, uint32 rainB, bool reportedA, bool reportedB, DayStatus status, uint64 readyAt)
    {
        Day storage d = _days[zoneId][day];
        return (d.rain[0], d.rain[1], d.reported[0], d.reported[1], d.status, d.readyAt);
    }

    function getPolicy() external view returns (Policy memory) {
        return policy;
    }

    function underwriterLossRatioBps() external view returns (uint256) {
        return uwPremiums == 0 ? 0 : uwPaid * BPS / uwPremiums;
    }

    // ------------------------------------------------------------------ internal

    function _rate(uint128 premium, uint128 payout, uint8 maxEvents) internal pure returns (uint256) {
        uint256 maxLoss = uint256(payout) * maxEvents;
        if (maxLoss == 0) return 0;
        return uint256(premium) * BPS / maxLoss;
    }

    function _min(uint256 a, uint256 b) internal pure returns (uint256) {
        return a < b ? a : b;
    }

    function _tryTransfer(address to, uint256 amt) internal returns (bool ok) {
        (bool success, bytes memory ret) =
            address(token).call(abi.encodeWithSelector(IERC20.transfer.selector, to, amt));
        ok = success && (ret.length == 0 || abi.decode(ret, (bool)));
    }

    function _revertWith(bytes4 err) internal pure {
        assembly {
            mstore(0, err)
            revert(0, 4)
        }
    }
}
